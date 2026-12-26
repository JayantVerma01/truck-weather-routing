from datetime import UTC, datetime, timedelta

from django.test import SimpleTestCase
from rest_framework.exceptions import ValidationError

from trips.errors import ServiceUnavailable
from trips.weather import Forecast, parse_forecasts

START = datetime(2026, 1, 10, 6, tzinfo=UTC)


def forecast(**overrides):
    values = {
        "wind": (10.0, 20.0, 40.0),
        "gust": (15.0, 25.0, 55.0),
        "rain": (0.0, 0.2, 0.4),
        "snow": (0.0, 0.5, 1.5),
    }
    return Forecast(start=int(START.timestamp()), **{**values, **overrides})


class ForecastTests(SimpleTestCase):
    def test_wind_is_interpolated(self):
        halfway = forecast().at(START + timedelta(minutes=90))
        self.assertEqual((halfway.wind_mph, halfway.gust_mph), (30, 40))

    def test_rain_and_snow_use_the_hour_containing_the_moment(self):
        # Totals stamped 07:00 fell between 06:00 and 07:00.
        early = forecast().at(START + timedelta(minutes=10))
        self.assertEqual((early.rain_in, early.snow_in), (0.2, 0.5))
        later = forecast().at(START + timedelta(minutes=70))
        self.assertEqual((later.rain_in, later.snow_in), (0.4, 1.5))

    def test_refuses_to_guess_outside_the_forecast(self):
        for moment in (START - timedelta(minutes=1), START + timedelta(hours=3)):
            with self.assertRaises(ValueError):
                forecast().at(moment)


class ParseTests(SimpleTestCase):
    def parse(self, **changes):
        entry = {
            "lat": 39.74,
            "lon": -104.99,
            "start": int(START.timestamp()),
            "wind": [12, 14.5],
            "gust": [20, 25],
            "rain": [0.1, 0.1],
            "showers": [0, 0.05],
            "snow": [0, 0],
            **changes,
        }
        return parse_forecasts([entry])[(39.74, -104.99)]

    def test_rain_includes_showers(self):
        self.assertEqual(self.parse().at(START).rain_in, 0.15)

    def test_missing_values_are_an_error_not_calm_weather(self):
        for name in ("wind", "rain", "snow"):
            with self.subTest(name), self.assertRaises(ServiceUnavailable):
                self.parse(**{name: [0, None]})

    def test_gusts_and_showers_are_optional(self):
        parsed = self.parse(gust=[None, 25], showers=[None, None])
        self.assertEqual(parsed.gust, (12, 25))
        self.assertEqual(parsed.rain, (0.1, 0.1))

    def test_unreadable_values_are_refused(self):
        for value in ([12], ["windy", 3], [float("inf"), 3], 12, "12"):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                self.parse(wind=value)
