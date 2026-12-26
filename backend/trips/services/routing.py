"""Truck routes from Valhalla, always aiming for three that really differ.

Valhalla knows truck speeds, bans and weight limits, but on its own it often returns
fewer than three routes, and its public server refuses trips over 1,500 km. So:

* missing options are found by detouring through a highway beside the direct route;
* long trips take their overall shape from OSRM, then Valhalla routes each leg.
"""

import logging
import re
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import cached_property
from itertools import pairwise
from math import ceil, cos, floor, hypot, radians

from django.conf import settings
from django.core.cache import cache

from trips.errors import NoRouteFound, ServiceUnavailable
from trips.geo import (
    MILES_PER_DEGREE_LAT,
    MeasuredLine,
    Point,
    bearing,
    decode_polyline,
    miles_between,
)

from .http import Throttle, request_json

logger = logging.getLogger(__name__)

ROUTE_COUNT = 3
CACHE_SECONDS = 12 * 60 * 60

TRACTOR_AND_TRAILER_LB = 35_000
LB_PER_TONNE = 2204.62

# Valhalla's 1,500 km limit applies to the straight lines between stops.
MAX_REQUEST_MILES = 930
# Above this, detours may not fit in one request, so splitting is worth trying.
MIN_SPLIT_MILES = 700
MAX_LEG_MILES = 900
WAYPOINT_SPACING_MILES = 225

MAX_SHARED = 0.8
MAX_TIME_RATIO = 1.6
# Detours to try, as (position along the trip, sideways offset) shares of its length.
DETOURS = ((0.5, 0.15), (0.5, -0.15), (0.5, 0.28), (0.5, -0.28), (0.3, 0.2), (0.7, -0.2))
MAX_OFFSET_MILES = 200

_valhalla_throttle = Throttle(1.0)
_osrm_throttle = Throttle(1.0)


@dataclass(frozen=True)
class Step:
    miles: float
    seconds: float
    road: str


@dataclass(frozen=True)
class Route:
    points: list[Point]
    steps: list[Step]

    @cached_property
    def miles(self) -> float:
        return sum(step.miles for step in self.steps)

    @cached_property
    def seconds(self) -> float:
        return sum(step.seconds for step in self.steps)

    @cached_property
    def line(self) -> MeasuredLine:
        return MeasuredLine(self.points, self.miles)

    def progress_at(self, mile: float) -> tuple[float, str]:
        """Seconds driven and the road being driven at a given mile."""
        travelled = seconds = 0.0
        road = ""
        for step in self.steps:
            road = step.road or road
            if step.miles > 0 and mile <= travelled + step.miles:
                return seconds + step.seconds * (mile - travelled) / step.miles, road
            travelled += step.miles
            seconds += step.seconds
        return self.seconds, road

    @cached_property
    def road_miles(self) -> dict[str, float]:
        """Miles on each named road, in the order the roads are first driven."""
        miles: dict[str, float] = {}
        for step in self.steps:
            if step.road:
                miles[step.road] = miles.get(step.road, 0) + step.miles
        return miles


@dataclass(frozen=True)
class Shape:
    """The outline of a long route, before a truck has been routed along it."""

    points: list[Point]
    seconds: float

    @cached_property
    def line(self) -> MeasuredLine:
        return MeasuredLine(self.points)


def find_routes(origin: Point, destination: Point, load_lb: float) -> list[Route]:
    # Rounding the load up to 1,000 lb lets small edits reuse the same routes.
    load_lb = ceil(load_lb / 1000) * 1000
    key = f"routes:{origin}:{destination}:{load_lb}".replace(" ", "")
    routes = cache.get(key)
    if routes is None:
        routes = []
        direct = miles_between(origin, destination)
        if direct <= MAX_REQUEST_MILES:
            routes = _pick_distinct(_whole_trip_candidates(origin, destination, load_lb))
        if len(routes) < ROUTE_COUNT and direct > MIN_SPLIT_MILES:
            shapes = _pick_distinct(_long_shapes(origin, destination))
            routes = max(routes, _drive_shapes(shapes, load_lb), key=len)
        if not routes:
            raise NoRouteFound()
        cache.set(key, routes, CACHE_SECONDS)
    return routes


def _pick_distinct[T: Route | Shape](candidates: Iterator[T]) -> list[T]:
    chosen: list[T] = []
    try:
        for route in candidates:
            if chosen and route.seconds > MAX_TIME_RATIO * min(r.seconds for r in chosen):
                continue
            if any(shared_share(route.line, other.line) > MAX_SHARED for other in chosen):
                continue
            chosen.append(route)
            if len(chosen) == ROUTE_COUNT:
                break
    except ServiceUnavailable:
        if not chosen:
            raise
        logger.warning("Routing stopped early with %d route(s)", len(chosen))
    return chosen


def shared_share(line: MeasuredLine, other: MeasuredLine) -> float:
    """Share of `line` that runs close to `other`, from 0 to 1."""
    nearby = max(0.1, min(2.0, line.length / 50))
    lat_size = nearby / MILES_PER_DEGREE_LAT
    lon_size = lat_size / cos(radians(line.points[0][0]))

    def cell(point: Point) -> tuple[int, int]:
        return floor(point[0] / lat_size), floor(point[1] / lon_size)

    occupied = {
        (row + r, column + c)
        for row, column in map(cell, other.every(nearby / 2))
        for r in (-1, 0, 1)
        for c in (-1, 0, 1)
    }
    samples = [cell(point) for point in line.every(nearby)]
    return sum(sample in occupied for sample in samples) / len(samples)


def detour_points(origin: Point, destination: Point) -> Iterator[Point]:
    """Points beside the straight line from origin to destination."""
    lon_scale = cos(radians((origin[0] + destination[0]) / 2))
    north = destination[0] - origin[0]
    east = (destination[1] - origin[1]) * lon_scale
    length = hypot(north, east)
    if length == 0:
        return
    limit = MAX_OFFSET_MILES / MILES_PER_DEGREE_LAT
    for along, sideways in DETOURS:
        offset = max(-limit, min(limit, sideways * length))
        yield (
            origin[0] + north * along + offset * east / length,
            origin[1] + (east * along - offset * north / length) / lon_scale,
        )


# Trips Valhalla can route in one request


def _whole_trip_candidates(origin: Point, destination: Point, load_lb: float) -> Iterator[Route]:
    ends = [_stop(origin), _stop(destination)]
    yield from valhalla_routes(ends, load_lb, alternates=ROUTE_COUNT - 1)
    for point in detour_points(origin, destination):
        if miles_between(origin, point) + miles_between(point, destination) > MAX_REQUEST_MILES:
            continue
        via = _stop(point, type="through", search_filter={"min_road_class": "primary"})
        try:
            yield from valhalla_routes([ends[0], via, ends[1]], load_lb)
        except NoRouteFound:
            continue


def valhalla_routes(locations: list[dict], load_lb: float, alternates: int = 0) -> list[Route]:
    _valhalla_throttle.wait()
    status, body = request_json(
        "routing",
        "POST",
        f"{settings.VALHALLA_URL}/route",
        accept=(200, 400),
        json={
            "locations": locations,
            "costing": "truck",
            "costing_options": {
                "truck": {"weight": round((load_lb + TRACTOR_AND_TRAILER_LB) / LB_PER_TONNE, 2)}
            },
            "alternates": alternates,
            "units": "miles",
            "directions_type": "maneuvers",
        },
    )
    if status == 400:
        logger.info("Valhalla found no route: %s", body.get("error"))
        raise NoRouteFound()
    trips = [body["trip"], *(option["trip"] for option in body.get("alternates", []))]
    return [_parse_trip(trip) for trip in trips]


def _stop(point: Point, **options) -> dict:
    return {"lat": round(point[0], 6), "lon": round(point[1], 6), **options}


def _parse_trip(trip: dict) -> Route:
    points: list[Point] = []
    steps: list[Step] = []
    for leg in trip["legs"]:
        points.extend(decode_polyline(leg["shape"], precision=6))
        steps.extend(
            Step(step["length"], step["time"], road_name(step.get("street_names", [])))
            for step in leg["maneuvers"]
        )
    return Route(points, steps)


NUMBERED_ROAD = re.compile(r"\b(I|Interstate|US|[A-Z]{2})[ -](\d+)")


def is_numbered(road: str) -> bool:
    return bool(NUMBERED_ROAD.match(road))


def road_name(names: list[str]) -> str:
    """Prefer a route number over a street name, Interstates first."""
    numbered = [match.groups() for match in map(NUMBERED_ROAD.search, names) if match]
    if not numbered:
        return names[0] if names else ""
    order = {"I": 0, "Interstate": 0, "US": 1}
    system, number = min(numbered, key=lambda road: order.get(road[0], 2))
    return f"I-{number}" if order.get(system) == 0 else f"{system} {number}"


# Trips that have to be split


def _long_shapes(origin: Point, destination: Point) -> Iterator[Shape]:
    yield from _osrm_shapes([origin, destination], alternatives=ROUTE_COUNT)
    for highway in _nearest_highways(list(detour_points(origin, destination))):
        yield from _osrm_shapes([origin, highway, destination])


def _osrm_shapes(points: list[Point], alternatives: int = 0) -> list[Shape]:
    _osrm_throttle.wait()
    path = ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in points)
    _, body = request_json(
        "routing",
        "GET",
        f"{settings.OSRM_URL}/route/v1/driving/{path}",
        accept=(200, 400),
        params={
            "overview": "full",
            "geometries": "polyline6",
            "alternatives": alternatives or "false",
            "continue_straight": "true",
        },
    )
    return [
        Shape(decode_polyline(route["geometry"], precision=6), route["duration"])
        for route in body.get("routes", [])
    ]


def _nearest_highways(points: list[Point]) -> list[Point]:
    """Snap points to the closest Interstate-grade road, dropping any that have none."""
    _valhalla_throttle.wait()
    status, body = request_json(
        "routing",
        "POST",
        f"{settings.VALHALLA_URL}/locate",
        accept=(200, 400),
        json={
            "locations": [_stop(p, search_filter={"min_road_class": "motorway"}) for p in points],
            "costing": "truck",
            "verbose": False,
        },
    )
    if status == 400:
        return []
    edges = [location["edges"][0] for location in body if location.get("edges")]
    return [(edge["correlated_lat"], edge["correlated_lon"]) for edge in edges]


def _drive_shapes(shapes: list[Shape], load_lb: float) -> list[Route]:
    """Route a truck along each shape, leg by leg, and join the legs."""
    with ThreadPoolExecutor(max_workers=8) as pool:
        pending = [
            [pool.submit(valhalla_routes, stops, load_lb) for stops in _legs(shape.line)]
            for shape in shapes
        ]

    routes, failure = [], None
    for legs in pending:
        try:
            driven = [leg.result()[0] for leg in legs]
        except (NoRouteFound, ServiceUnavailable) as error:
            failure = error
            continue
        routes.append(
            Route(
                points=[point for leg in driven for point in leg.points],
                steps=[step for leg in driven for step in leg.steps],
            )
        )
    if not routes and failure:
        raise failure
    return routes


def _legs(line: MeasuredLine) -> list[list[dict]]:
    """Split a line into requests short enough for Valhalla."""
    leg_count = int(line.length // MAX_LEG_MILES) + 1
    leg_miles = line.length / leg_count
    waypoints = int(leg_miles // WAYPOINT_SPACING_MILES)

    def on_highway(mile: float, kind: str) -> dict:
        point = line.point_at(mile)
        # The heading keeps the truck on its own side of a divided highway.
        heading = round(bearing(point, line.point_at(mile + 0.1))) % 360
        return _stop(point, type=kind, heading=heading, heading_tolerance=45)

    ends = [
        _stop(line.points[0]),
        *(on_highway(leg_miles * index, "break") for index in range(1, leg_count)),
        _stop(line.points[-1]),
    ]
    return [
        [
            start,
            *(
                on_highway(leg_miles * (index + part / (waypoints + 1)), "through")
                for part in range(1, waypoints + 1)
            ),
            end,
        ]
        for index, (start, end) in enumerate(pairwise(ends))
    ]
