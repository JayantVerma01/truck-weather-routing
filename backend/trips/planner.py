"""Turns a trip request into ranked routes with weather along the way."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from itertools import groupby
from math import ceil, floor

from .corridor import FORECAST_HOURS, Grid, build_grid, build_heatmap
from .errors import RoutesChanged, ServiceUnavailable
from .geo import Point, encode_polyline, timezone_at
from .ranking import RouteSummary, explain, summarize
from .risk import Assessment, Conditions, RiskLevel, assess
from .services.routing import ROUTE_COUNT, Route, find_routes, is_numbered
from .weather import HOUR, Forecast, round_point


@dataclass(frozen=True)
class TripRequest:
    origin: Point
    destination: Point
    departure: datetime
    load_lb: float
    interval_miles: int


@dataclass(frozen=True)
class Stop:
    """Where the truck is at a checkpoint, before the weather is known."""

    mile: float
    point: Point
    eta: datetime
    road: str


@dataclass(frozen=True)
class Checkpoint:
    stop: Stop
    conditions: Conditions
    assessment: Assessment


@dataclass(frozen=True)
class RatedRoute:
    route: Route
    name: str
    checkpoints: list[Checkpoint]
    spans: list[tuple[float, float]]
    summary: RouteSummary


@dataclass(frozen=True)
class Draft:
    """The routes for a trip, and the forecast needed to rate them."""

    routes: list[Route]
    stops: list[list[Stop]]
    grid: Grid
    points: list[Point]
    start: int  # Unix time, on the hour
    end: int


def draft_trip(trip: TripRequest) -> Draft:
    routes = find_routes(trip.origin, trip.destination, trip.load_lb)
    stops = [place_stops(route, trip.departure, trip.interval_miles) for route in routes]
    grid = build_grid([route.line for route in routes])
    points = [stop.point for route_stops in stops for stop in route_stops] + grid.points
    last_arrival = max(route_stops[-1].eta for route_stops in stops)
    end = max(last_arrival, trip.departure + timedelta(hours=FORECAST_HOURS))
    return Draft(
        routes,
        stops,
        grid,
        points=list(dict.fromkeys(map(round_point, points))),
        start=floor(trip.departure.timestamp() / HOUR) * HOUR,
        end=ceil(end.timestamp() / HOUR) * HOUR,
    )


def forecast_needed(trip: TripRequest) -> dict:
    draft = draft_trip(trip)
    return {"points": draft.points, "start": draft.start, "end": draft.end}


def plan_trip(trip: TripRequest, forecasts: dict[Point, Forecast]) -> dict:
    draft = draft_trip(trip)
    if any(point not in forecasts for point in draft.points):
        raise RoutesChanged()
    if not all(forecasts[point].covers(draft.start, draft.end) for point in draft.points):
        raise ServiceUnavailable("The forecast does not cover this whole trip yet.")

    names = route_names(draft.routes)
    rated = [
        rate_route(route, name, stops, forecasts, trip.load_lb)
        for route, name, stops in zip(draft.routes, names, draft.stops, strict=True)
    ]
    rated.sort(key=lambda option: option.summary.ranking_key)

    return {
        "departure": _utc(trip.departure),
        "timezone": timezone_at(*trip.origin),
        "load_lb": trip.load_lb,
        "interval_miles": trip.interval_miles,
        "routes_wanted": ROUTE_COUNT,
        "recommendation": {
            "route_id": "A",
            "passable": rated[0].summary.passable,
            "reason": explain(rated[0].summary, [option.summary for option in rated[1:]]),
        },
        "routes": [_route_json(id_, option) for id_, option in zip("ABC", rated, strict=False)],
        "heatmap": build_heatmap(draft.grid, forecasts, trip.departure, trip.load_lb),
    }


def place_stops(route: Route, departure: datetime, interval: int) -> list[Stop]:
    """A checkpoint at the start, every `interval` miles, and at the destination."""
    miles = [float(mile) for mile in range(0, int(route.miles) + 1, interval)]
    if len(miles) > 1 and route.miles - miles[-1] < 1:
        miles.pop()  # The destination would sit on top of it.
    miles.append(route.miles)

    stops = []
    for mile in miles:
        seconds, road = route.progress_at(mile)
        eta = departure.astimezone(UTC) + timedelta(seconds=seconds)
        stops.append(Stop(mile, route.line.point_at(mile), eta, road))
    return stops


def rate_route(
    route: Route,
    name: str,
    stops: Sequence[Stop],
    forecasts: dict[Point, Forecast],
    load_lb: float,
) -> RatedRoute:
    checkpoints = []
    for stop in stops:
        conditions = forecasts[round_point(stop.point)].at(stop.eta)
        checkpoints.append(Checkpoint(stop, conditions, assess(conditions, load_lb)))
    spans = checkpoint_spans([stop.mile for stop in stops])
    summary = summarize(
        [
            (end - start, checkpoint.assessment.level)
            for (start, end), checkpoint in zip(spans, checkpoints, strict=True)
        ],
        route.seconds,
    )
    return RatedRoute(route, name, checkpoints, spans, summary)


def checkpoint_spans(miles: Sequence[float]) -> list[tuple[float, float]]:
    """The stretch each checkpoint speaks for: halfway to its neighbours."""
    middles = [(a + b) / 2 for a, b in zip(miles, miles[1:], strict=False)]
    return list(zip([miles[0], *middles], [*middles, miles[-1]], strict=True))


def route_names(routes: Sequence[Route]) -> list[str]:
    """Name each route by its longest road plus the road that sets it apart."""
    names = []
    for route in routes:
        named = route.road_miles
        # "US 20" means more to a driver than a local name for the same road.
        roads = {road: miles for road, miles in named.items() if is_numbered(road)} or named
        if not roads:
            names.append("Local roads")
            continue
        others = [other.road_miles for other in routes if other is not route]

        def extra_miles(road, roads=roads, others=others):
            return roads[road] - max((other.get(road, 0) for other in others), default=0)

        longest = max(roads, key=roads.get)
        rest = [road for road in roads if road != longest and extra_miles(road) > 0]
        chosen = {longest, max(rest, key=extra_miles)} if rest else {longest}
        names.append(" and ".join(road for road in roads if road in chosen))
    return names


def _route_json(route_id: str, option: RatedRoute) -> dict:
    summary = option.summary
    return {
        "id": route_id,
        "name": option.name,
        "miles": round(summary.miles, 1),
        "seconds": round(summary.seconds),
        "arrival": _utc(option.checkpoints[-1].stop.eta),
        "passable": summary.passable,
        "average_risk": round(summary.average_risk, 2),
        "worst_level": _slug(max(c.assessment.level for c in option.checkpoints)),
        "miles_by_level": {
            _slug(level): round(miles, 1) for level, miles in summary.miles_by_level.items()
        },
        "sections": _sections(option),
        "checkpoints": [_checkpoint_json(checkpoint) for checkpoint in option.checkpoints],
    }


def _sections(option: RatedRoute) -> list[dict]:
    """The route cut into runs of equal risk, ready to draw."""
    sections = []
    rated_spans = zip(option.spans, option.checkpoints, strict=True)
    for level, run in groupby(rated_spans, key=lambda pair: pair[1].assessment.level):
        spans = [span for span, _ in run]
        start, end = spans[0][0], spans[-1][1]
        sections.append(
            {
                "level": _slug(level),
                "start_mile": round(start, 1),
                "end_mile": round(end, 1),
                "path": encode_polyline(option.route.line.between(start, end)),
            }
        )
    return sections


def _checkpoint_json(checkpoint: Checkpoint) -> dict:
    stop, conditions, assessment = checkpoint.stop, checkpoint.conditions, checkpoint.assessment
    return {
        "mile": round(stop.mile, 1),
        "lat": round(stop.point[0], 5),
        "lon": round(stop.point[1], 5),
        "eta": _utc(stop.eta),
        "timezone": timezone_at(*stop.point),
        "road": stop.road,
        "wind_mph": conditions.wind_mph,
        "gust_mph": conditions.gust_mph,
        "rain_in": conditions.rain_in,
        "snow_in": conditions.snow_in,
        "level": _slug(assessment.level),
        "wind_level": _slug(assessment.wind),
        "rain_level": _slug(assessment.rain),
        "snow_level": _slug(assessment.snow),
        "raised_by_load": assessment.raised_by_load,
    }


def _slug(level: RiskLevel) -> str:
    return level.name.lower()


def _utc(moment: datetime) -> str:
    return f"{moment.astimezone(UTC):%Y-%m-%dT%H:%M:%SZ}"
