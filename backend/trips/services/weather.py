"""Hourly forecasts from Open-Meteo."""

from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from itertools import batched
from math import ceil

from django.conf import settings
from django.core.cache import cache

from trips.errors import ServiceUnavailable
from trips.geo import Point
from trips.risk import Conditions

from .http import Allowance, request_json

FORECAST_DAYS = 16
BLOCK_DAYS = 4
POINTS_PER_REQUEST = 100
CACHE_SECONDS = 30 * 60
HOUR = 3600

# Open-Meteo's free tier counts every location, up to 600 a minute.
_allowance = Allowance(per_minute=580)

VARIABLES = ("wind_speed_10m", "wind_gusts_10m", "rain", "showers", "snowfall")


@dataclass(frozen=True)
class Forecast:
    """Hourly values for one place, starting at `start` (unix time)."""

    start: int
    wind: tuple[float, ...]
    gust: tuple[float, ...]
    rain: tuple[float, ...]
    snow: tuple[float, ...]

    def covers(self, start: datetime, end: datetime) -> bool:
        final = self.start + (len(self.wind) - 1) * HOUR
        return self.start <= start.timestamp() and end.timestamp() <= final

    def at(self, moment: datetime) -> Conditions:
        """Conditions at a moment between two forecast hours.

        Wind is an instantaneous reading, so it is interpolated. Rain and snow are
        totals for the hour that ends at each timestamp, so the hour containing the
        moment is used as is, which makes it an inches-per-hour rate.
        """
        position = (moment.timestamp() - self.start) / HOUR
        last = len(self.wind) - 1
        if not 0 <= position <= last:
            raise ValueError("Moment is outside the downloaded forecast.")
        before = int(position)
        after = min(before + 1, last)
        share = position - before
        return Conditions(
            wind_mph=round(_blend(self.wind[before], self.wind[after], share), 1),
            gust_mph=round(_blend(self.gust[before], self.gust[after], share), 1),
            rain_in=round(self.rain[after], 3),
            snow_in=round(self.snow[after], 2),
        )


def _blend(a: float, b: float, share: float) -> float:
    return a + (b - a) * share


def round_point(point: Point) -> Point:
    """About half a mile, far finer than the forecast model's own grid."""
    return (round(point[0], 2), round(point[1], 2))


def fetch_forecasts(
    points: Iterable[Point], start: datetime, end: datetime
) -> dict[Point, Forecast]:
    """Forecasts keyed by rounded point, covering every moment from start to end."""
    keys = {point: f"weather:{point[0]}:{point[1]}" for point in map(round_point, points)}
    cached = cache.get_many(keys.values())
    forecasts = {
        point: cached[key]
        for point, key in keys.items()
        if key in cached and cached[key].covers(start, end)
    }
    missing = [point for point in keys if point not in forecasts]

    if missing:
        first, final = _download_window(start, end)
        batches = list(batched(missing, POINTS_PER_REQUEST, strict=False))
        with ThreadPoolExecutor(max_workers=4) as pool:
            for batch in pool.map(lambda group: _download(group, first, final), batches):
                forecasts.update(batch)
        cache.set_many({keys[point]: forecasts[point] for point in missing}, CACHE_SECONDS)
    return forecasts


def _download_window(start: datetime, end: datetime) -> tuple[datetime, datetime]:
    """Whole days from today, in blocks, so a changed departure can reuse the download."""
    today = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    first = min(today, start.astimezone(UTC).replace(minute=0, second=0, microsecond=0))
    days_needed = (end + timedelta(hours=1) - today) / timedelta(days=1)
    days = min(FORECAST_DAYS, ceil(days_needed / BLOCK_DAYS) * BLOCK_DAYS)
    return first, today + timedelta(days=days, hours=-1)


def _download(points: tuple[Point, ...], first: datetime, final: datetime) -> dict:
    _allowance.spend(len(points))
    _, body = request_json(
        "weather",
        "POST",
        settings.OPEN_METEO_URL,
        data={
            "latitude": ",".join(str(lat) for lat, _ in points),
            "longitude": ",".join(str(lon) for _, lon in points),
            "hourly": ",".join(VARIABLES),
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "timeformat": "unixtime",
            "timezone": "GMT",
            "start_hour": f"{first:%Y-%m-%dT%H:%M}",
            "end_hour": f"{final:%Y-%m-%dT%H:%M}",
        },
    )
    # A single location comes back as an object instead of a list.
    entries = body if isinstance(body, list) else [body]
    if len(entries) != len(points):
        raise ServiceUnavailable("The weather service returned an incomplete forecast.")
    return {point: _parse(entry["hourly"]) for point, entry in zip(points, entries, strict=True)}


def _parse(hourly: dict) -> Forecast:
    wind = hourly["wind_speed_10m"]
    rain = hourly["rain"]
    if None in wind or None in rain or None in hourly["snowfall"]:
        # Guessing here could mark a dangerous stretch as Low.
        raise ServiceUnavailable("The forecast does not cover this whole trip yet.")
    gusts, showers = hourly["wind_gusts_10m"], hourly["showers"]
    return Forecast(
        start=hourly["time"][0],
        wind=tuple(wind),
        gust=tuple(w if g is None else g for g, w in zip(gusts, wind, strict=True)),
        rain=tuple(steady + (burst or 0) for steady, burst in zip(rain, showers, strict=True)),
        snow=tuple(hourly["snowfall"]),
    )
