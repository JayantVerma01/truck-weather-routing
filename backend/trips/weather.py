"""Hourly forecasts, downloaded by the browser and read here.

Open-Meteo limits free use by address, and a hosted server shares its address with other
people's apps. So the browser does the download, and the API says what it needs and reads it.
"""

from dataclasses import dataclass
from datetime import datetime
from math import isfinite

from rest_framework.exceptions import ValidationError

from .errors import ServiceUnavailable
from .geo import Point
from .risk import Conditions

HOUR = 3600


@dataclass(frozen=True)
class Forecast:
    """Hourly values for one place, starting at `start` (unix time)."""

    start: int
    wind: tuple[float, ...]
    gust: tuple[float, ...]
    rain: tuple[float, ...]
    snow: tuple[float, ...]

    def covers(self, start: int, end: int) -> bool:
        return self.start <= start and end <= self.start + (len(self.wind) - 1) * HOUR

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


def parse_forecasts(entries) -> dict[Point, Forecast]:
    """Forecasts keyed by rounded point. Expects mph and inches."""
    if not isinstance(entries, list):
        raise ValidationError({"forecasts": "Send the forecast for each point."})
    try:
        return {round_point((entry["lat"], entry["lon"])): _parse(entry) for entry in entries}
    except (KeyError, TypeError, ValueError, OverflowError):
        raise ValidationError({"forecasts": "The forecast could not be read."}) from None


def _parse(entry: dict) -> Forecast:
    wind, rain, snow = entry["wind"], entry["rain"], entry["snow"]
    if None in wind or None in rain or None in snow:
        # Guessing here could mark a dangerous stretch as Low.
        raise ServiceUnavailable("The forecast does not cover this whole trip yet.")
    gusts = [w if g is None else g for g, w in zip(entry["gust"], wind, strict=True)]
    # Rain is steady rain plus showers, which the model reports apart.
    totals = [steady + (burst or 0) for steady, burst in zip(rain, entry["showers"], strict=True)]
    if len(rain) != len(wind) or len(snow) != len(wind):
        raise ValueError("Every series needs the same hours.")
    return Forecast(int(entry["start"]), *map(_numbers, (wind, gusts, totals, snow)))


def _numbers(values: list) -> tuple[float, ...]:
    numbers = tuple(map(float, values))
    if not all(map(isfinite, numbers)):
        raise ValueError("Forecast values must be finite.")
    return numbers
