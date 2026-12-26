"""Weather risk rules from the brief.

The published ranges share their edges (rain of 0.25 in/hr is both Moderate and
High), so a value sitting on an edge takes the higher level. The exception is the
top band for rain and snow, which the brief writes as "greater than".
"""

from bisect import bisect_right
from dataclasses import dataclass
from enum import IntEnum


class RiskLevel(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


@dataclass(frozen=True)
class Scale:
    """Where Moderate, High, Severe and No Travel begin for one weather condition."""

    starts: tuple[float, float, float, float]
    no_travel_at_limit: bool = False

    def level(self, value: float) -> RiskLevel:
        limit = self.starts[-1]
        if value > limit or (self.no_travel_at_limit and value == limit):
            return RiskLevel.NO_TRAVEL
        return RiskLevel(bisect_right(self.starts[:-1], value))

    def position_in_band(self, value: float) -> float:
        """How far through its band a value sits, from 0 to 1."""
        level = self.level(value)
        if level == RiskLevel.NO_TRAVEL:
            return 1.0
        edges = (0.0, *self.starts)
        low, high = edges[level], edges[level + 1]
        return max(0.0, min(1.0, (value - low) / (high - low)))


WIND_MPH = Scale((25, 35, 45, 55), no_travel_at_limit=True)
RAIN_IN_PER_HOUR = Scale((0.10, 0.25, 0.50, 1.00))
SNOW_IN_PER_HOUR = Scale((0.5, 1.0, 2.0, 3.0))

HEAVY_LOAD_LB = 30_000
VERY_HEAVY_LOAD_LB = 40_000


@dataclass(frozen=True)
class Conditions:
    wind_mph: float
    gust_mph: float
    rain_in: float
    snow_in: float


@dataclass(frozen=True)
class Assessment:
    level: RiskLevel
    wind: RiskLevel
    rain: RiskLevel
    snow: RiskLevel
    raised_by_load: bool


def wind_level(wind_mph: float, load_lb: float) -> RiskLevel:
    level = WIND_MPH.level(wind_mph)
    if level == RiskLevel.SEVERE and load_lb > HEAVY_LOAD_LB:
        return RiskLevel.NO_TRAVEL
    if level == RiskLevel.HIGH and load_lb > VERY_HEAVY_LOAD_LB:
        return RiskLevel.SEVERE
    return level


def assess(conditions: Conditions, load_lb: float) -> Assessment:
    """Rate a checkpoint by its worst single condition."""
    wind = wind_level(conditions.wind_mph, load_lb)
    rain = RAIN_IN_PER_HOUR.level(conditions.rain_in)
    snow = SNOW_IN_PER_HOUR.level(conditions.snow_in)
    return Assessment(
        level=max(wind, rain, snow),
        wind=wind,
        rain=rain,
        snow=snow,
        raised_by_load=wind > WIND_MPH.level(conditions.wind_mph),
    )


def heat_values(conditions: Conditions, load_lb: float) -> tuple[float, float, float]:
    """Wind, rain and snow as 0-5 values the heatmap can blend smoothly.

    The whole number is the risk level and the fraction is the position inside
    that band, so the heatmap and the checkpoints always agree.
    """
    return (
        wind_level(conditions.wind_mph, load_lb) + WIND_MPH.position_in_band(conditions.wind_mph),
        _heat(RAIN_IN_PER_HOUR, conditions.rain_in),
        _heat(SNOW_IN_PER_HOUR, conditions.snow_in),
    )


def _heat(scale: Scale, value: float) -> float:
    return scale.level(value) + scale.position_in_band(value)
