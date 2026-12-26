from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import responses
from django.conf import settings
from django.core.cache import cache
from django.test import SimpleTestCase

from trips.errors import ServiceUnavailable
from trips.services.http import Allowance
from trips.services.weather import Forecast, fetch_forecasts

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


class FetchTests(SimpleTestCase):
    point = (39.74, -104.99)

    def setUp(self):
        cache.clear()
        self.now = datetime.now(UTC)

    def reply(self, days=4, **overrides):
        first = self.now.replace(hour=0, minute=0, second=0, microsecond=0)
        hours = days * 24
        hourly = {
            "time": [int(first.timestamp()) + hour * 3600 for hour in range(hours)],
            "wind_speed_10m": [12.0] * hours,
            "wind_gusts_10m": [20.0] * hours,
            "rain": [0.1] * hours,
            "showers": [0.05] * hours,
            "snowfall": [0.0] * hours,
            **overrides,
        }
        responses.post(settings.OPEN_METEO_URL, json={"hourly": hourly})

    def fetch(self, hours_ahead=0):
        start = self.now + timedelta(hours=hours_ahead)
        return fetch_forecasts([self.point], start, start + timedelta(hours=48))

    @responses.activate
    def test_rain_includes_showers(self):
        self.reply()
        self.assertEqual(self.fetch()[self.point].at(self.now).rain_in, 0.15)

    @responses.activate
    def test_a_later_departure_reuses_the_download(self):
        self.reply()
        self.fetch()
        self.fetch(hours_ahead=3)
        self.assertEqual(len(responses.calls), 1)

    @responses.activate
    def test_missing_values_are_an_error_not_calm_weather(self):
        self.reply(wind_speed_10m=[None] * 96)
        with self.assertRaises(ServiceUnavailable):
            self.fetch()

    @responses.activate
    def test_rate_limit_message(self):
        responses.post(settings.OPEN_METEO_URL, json={"error": True}, status=429)
        with self.assertRaisesMessage(ServiceUnavailable, "busy"):
            self.fetch()


class AllowanceTests(SimpleTestCase):
    def test_waits_only_when_the_window_is_full(self):
        clock = [1000.0]
        with patch("trips.services.http.time") as fake_time:
            fake_time.monotonic.side_effect = lambda: clock[0]
            fake_time.sleep.side_effect = lambda s: clock.__setitem__(0, clock[0] + s)
            allowance = Allowance(per_minute=100)
            allowance.spend(60)
            allowance.spend(40)
            self.assertEqual(clock[0], 1000)
            allowance.spend(10)
            self.assertEqual(clock[0], 1060)
