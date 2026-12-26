from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.test import SimpleTestCase

from trips.corridor import FORECAST_HOURS
from trips.geo import decode_polyline
from trips.planner import checkpoint_spans, place_stops
from trips.services.routing import Route, Step
from trips.services.weather import Forecast, round_point

DENVER = (39.7392, -104.9903)
CHEYENNE = (41.14, -104.8202)


def straight_route(offset, seconds, road, miles=100.0):
    middle = ((DENVER[0] + CHEYENNE[0]) / 2, -104.9 + offset)
    return Route([DENVER, middle, CHEYENNE], [Step(miles, seconds, road)])


ROUTES = [
    straight_route(0, 6000, "I-25"),
    straight_route(0.6, 7000, "US 85"),
    straight_route(-0.4, 8000, "US 287"),
]


def forecasts_with_wind(wind_at):
    """Stand-in for the weather service. `wind_at(lat, lon, hour)` gives mph."""

    def fetch(points, start, end):
        first = int(start.timestamp()) // 3600 * 3600
        hours = int((end.timestamp() - first) // 3600) + 2
        zeros = (0.0,) * hours
        return {
            point: Forecast(
                first,
                wind=tuple(float(wind_at(*point, hour)) for hour in range(hours)),
                gust=zeros,
                rain=zeros,
                snow=zeros,
            )
            for point in map(round_point, points)
        }

    return fetch


def tomorrow_at_eight():
    return (datetime.now(ZoneInfo("America/Denver")) + timedelta(days=1)).strftime("%Y-%m-%dT08:00")


class TripApiTests(SimpleTestCase):
    def post(self, wind_at=lambda lat, lon, hour: 5, **changes):
        payload = {
            "origin": {"lat": DENVER[0], "lon": DENVER[1]},
            "destination": {"lat": CHEYENNE[0], "lon": CHEYENNE[1]},
            "departure": tomorrow_at_eight(),
            "load_lb": 20_000,
            "interval_miles": 25,
            **changes,
        }
        with (
            patch("trips.planner.find_routes", return_value=ROUTES),
            patch("trips.planner.fetch_forecasts", side_effect=forecasts_with_wind(wind_at)),
        ):
            return self.client.post("/api/trips/", payload, content_type="application/json")

    def test_calm_weather_recommends_the_fastest(self):
        body = self.post().json()
        self.assertEqual([route["name"] for route in body["routes"]], ["I-25", "US 85", "US 287"])
        self.assertEqual(body["recommendation"]["route_id"], "A")
        self.assertTrue(body["recommendation"]["passable"])

    def test_wind_on_the_fast_route_changes_the_recommendation(self):
        def wind(lat, lon, hour):
            return 48 if 40.2 < lat < 40.7 and -105 < lon < -104.8 else 5

        body = self.post(wind).json()
        self.assertEqual(body["routes"][0]["name"], "US 85")
        self.assertIn("Severe miles", body["recommendation"]["reason"])
        self.assertIn("0 against 25", body["recommendation"]["reason"])
        interstate = next(route for route in body["routes"] if route["name"] == "I-25")
        self.assertEqual(interstate["miles_by_level"]["severe"], 25)
        self.assertEqual([s["level"] for s in interstate["sections"]], ["low", "severe", "low"])

    def test_heavy_load_makes_the_same_wind_impassable(self):
        body = self.post(lambda lat, lon, hour: 48, load_lb=30_001).json()
        self.assertFalse(body["recommendation"]["passable"])
        checkpoint = body["routes"][0]["checkpoints"][0]
        self.assertEqual(checkpoint["level"], "no_travel")
        self.assertTrue(checkpoint["raised_by_load"])

    def test_weather_is_read_at_arrival_time(self):
        # The wind rises 10 mph every hour, everywhere.
        checkpoints = self.post(lambda lat, lon, hour: hour * 10).json()["routes"][0]["checkpoints"]
        self.assertEqual([c["mile"] for c in checkpoints], [0, 25, 50, 75, 100])
        # 100 miles in 6,000 s is 25 minutes between checkpoints.
        self.assertEqual([c["wind_mph"] for c in checkpoints], [0, 4.2, 8.3, 12.5, 16.7])

    def test_departure_is_local_to_the_origin(self):
        body = self.post().json()
        local = datetime.fromisoformat(body["departure"]).astimezone(ZoneInfo("America/Denver"))
        self.assertEqual((local.hour, body["timezone"]), (8, "America/Denver"))
        self.assertEqual(body["routes"][0]["checkpoints"][0]["eta"], body["departure"])

    def test_sections_join_into_the_whole_route(self):
        route = self.post().json()["routes"][0]
        path = [p for s in route["sections"] for p in decode_polyline(s["path"], precision=5)]
        self.assertAlmostEqual(path[0][0], DENVER[0], places=4)
        self.assertAlmostEqual(path[-1][0], CHEYENNE[0], places=4)

    def test_heatmap_covers_48_hours_for_every_node(self):
        heatmap = self.post().json()["heatmap"]
        for layer in heatmap["layers"].values():
            self.assertEqual(len(layer), FORECAST_HOURS + 1)
            self.assertTrue(all(len(hour) == len(heatmap["nodes"]) for hour in layer))

    def test_validation(self):
        past = (datetime.now() - timedelta(days=2)).strftime("%Y-%m-%dT08:00")
        far = (datetime.now() + timedelta(days=20)).strftime("%Y-%m-%dT08:00")
        cases = [
            ("departure", past),
            ("departure", far),
            ("departure", "tomorrow"),
            ("departure", "2030-01-01T08:00:00Z"),
            ("load_lb", 0),
            ("load_lb", 90_000),
            ("load_lb", "heavy"),
            ("interval_miles", 15),
            ("destination", {"lat": DENVER[0], "lon": DENVER[1]}),
            ("origin", {"lat": 51.5, "lon": -0.12}),
        ]
        for field, value in cases:
            with self.subTest(field=field, value=value):
                response = self.post(**{field: value})
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json())


class CheckpointTests(SimpleTestCase):
    def test_spans_split_the_gap_between_neighbours(self):
        self.assertEqual(
            checkpoint_spans([0, 50, 100, 120]), [(0, 25), (25, 75), (75, 110), (110, 120)]
        )

    def test_destination_is_always_the_last_stop(self):
        start = datetime(2026, 1, 1, tzinfo=UTC)
        for miles, expected in ((120, [0, 50, 100, 120]), (100.4, [0, 50, 100.4]), (20, [0, 20])):
            with self.subTest(miles=miles):
                stops = place_stops(straight_route(0, 6000, "I-25", miles), start, 50)
                self.assertEqual([stop.mile for stop in stops], expected)
