from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase

from trips.errors import NoRouteFound, ServiceUnavailable
from trips.geo import miles_between
from trips.services import routing
from trips.services.routing import Route, Step, detour_points, find_routes, road_name

DALLAS = (32.7767, -96.797)
HOUSTON = (29.7604, -95.3698)


def route(bulge=0.0, seconds=14_000.0):
    """Dallas to Houston, pushed east by `bulge` degrees in the middle."""
    middle = (31.27, -96.08 + bulge)
    points = [
        (a[0] + (b[0] - a[0]) * i / 50, a[1] + (b[1] - a[1]) * i / 50)
        for a, b in ((DALLAS, middle), (middle, HOUSTON))
        for i in range(51)
    ]
    miles = sum(miles_between(a, b) for a, b in zip(points, points[1:], strict=False))
    return Route(points, [Step(miles, seconds, "I-45")])


class FindRoutesTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def find(self, *replies):
        with patch.object(routing, "valhalla_routes", side_effect=replies) as valhalla:
            return find_routes(DALLAS, HOUSTON, 30_000), valhalla

    def test_uses_alternates_when_there_are_enough(self):
        options = [route(0), route(1), route(-1)]
        routes, valhalla = self.find(options)
        self.assertEqual(routes, options)
        self.assertEqual(valhalla.call_count, 1)

    def test_fills_missing_options_with_detours(self):
        direct, east, west = route(0), route(1), route(-1)
        routes, valhalla = self.find([direct], [east], NoRouteFound(), [west])
        self.assertEqual(routes, [direct, east, west])
        self.assertEqual(valhalla.call_count, 4)

    def test_skips_near_duplicates_and_very_slow_detours(self):
        direct, east = route(0), route(1)
        copy, slow = route(0.001), route(-1, seconds=30_000)
        routes, _ = self.find([direct, copy], [slow], [east], *([[copy]] * 5))
        self.assertEqual(routes, [direct, east])

    def test_keeps_what_it_has_if_the_service_drops_out(self):
        direct = route(0)
        routes, _ = self.find([direct], ServiceUnavailable())
        self.assertEqual(routes, [direct])

    def test_no_route(self):
        with self.assertRaises(NoRouteFound):
            self.find(*([NoRouteFound()] * 7))


class RouteTests(SimpleTestCase):
    def test_progress_follows_the_speed_of_each_step(self):
        drive = Route([DALLAS, HOUSTON], [Step(10, 1200, "Main Street"), Step(60, 3600, "I-45")])
        self.assertEqual(drive.progress_at(5), (600, "Main Street"))
        self.assertEqual(drive.progress_at(40), (1200 + 1800, "I-45"))
        self.assertEqual(drive.progress_at(70), (4800, "I-45"))

    def test_detours_sit_on_both_sides(self):
        east, west = list(detour_points(DALLAS, HOUSTON))[:2]
        middle_lon = (DALLAS[1] + HOUSTON[1]) / 2
        self.assertLess(min(east[1], west[1]), middle_lon)
        self.assertGreater(max(east[1], west[1]), middle_lon)


class LongRouteTests(SimpleTestCase):
    def test_legs_stay_within_the_limit_and_join_up(self):
        line = Route([(34, -118), (41, -74)], [Step(2600, 1, "")]).line
        legs = routing._legs(line)
        self.assertEqual(len(legs), 3)
        for leg in legs:
            stops = [(stop["lat"], stop["lon"]) for stop in leg]
            miles = sum(miles_between(a, b) for a, b in zip(stops, stops[1:], strict=False))
            self.assertLess(miles, 930)
        for before, after in zip(legs, legs[1:], strict=False):
            self.assertEqual(before[-1], after[0])


class RoadNameTests(SimpleTestCase):
    def test_names(self):
        cases = [
            (["US 6", "I 76 East"], "I-76"),
            (["South Interstate 45", "US 75"], "I-45"),
            (["TX 19"], "TX 19"),
            (["West 6th Avenue Freeway"], "West 6th Avenue Freeway"),
            ([], ""),
        ]
        for names, expected in cases:
            with self.subTest(names=names):
                self.assertEqual(road_name(names), expected)
