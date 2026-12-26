"""Distances, time zones, encoded polylines and measuring along a line."""

from bisect import bisect_left, bisect_right
from collections.abc import Iterable, Sequence
from itertools import accumulate, pairwise
from math import asin, atan2, cos, degrees, radians, sin, sqrt

from tzfpy import get_tz

EARTH_RADIUS_MILES = 3958.8
MILES_PER_DEGREE_LAT = 69.0

Point = tuple[float, float]  # latitude, longitude


def miles_between(a: Point, b: Point) -> float:
    lat1, lon1, lat2, lon2 = map(radians, (*a, *b))
    half_chord = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * asin(sqrt(min(1.0, half_chord)))


def bearing(a: Point, b: Point) -> float:
    lat1, lon1, lat2, lon2 = map(radians, (*a, *b))
    east = sin(lon2 - lon1) * cos(lat2)
    north = cos(lat1) * sin(lat2) - sin(lat1) * cos(lat2) * cos(lon2 - lon1)
    return degrees(atan2(east, north)) % 360


def timezone_at(lat: float, lon: float) -> str:
    return get_tz(lon, lat) or "UTC"


def decode_polyline(encoded: str, precision: int) -> list[Point]:
    scale = 10**precision
    values, points = [0, 0], []
    index = axis = 0
    while index < len(encoded):
        shift = result = 0
        while True:
            chunk = ord(encoded[index]) - 63
            index += 1
            result |= (chunk & 0x1F) << shift
            shift += 5
            if chunk < 0x20:
                break
        values[axis] += ~(result >> 1) if result & 1 else result >> 1
        if axis:
            points.append((values[0] / scale, values[1] / scale))
        axis ^= 1
    return points


def encode_polyline(points: Iterable[Point], precision: int = 5) -> str:
    scale = 10**precision
    output: list[str] = []
    previous = (0, 0)
    for lat, lon in points:
        current = (round(lat * scale), round(lon * scale))
        for value, before in zip(current, previous, strict=True):
            delta = value - before
            delta = ~(delta << 1) if delta < 0 else delta << 1
            while delta >= 0x20:
                output.append(chr((0x20 | (delta & 0x1F)) + 63))
                delta >>= 5
            output.append(chr(delta + 63))
        previous = current
    return "".join(output)


class MeasuredLine:
    """A line that can be addressed by distance along it.

    `length` rescales the line to the road distance reported by the router, which
    differs very slightly from the length of the drawn shape.
    """

    def __init__(self, points: Sequence[Point], length: float | None = None):
        self.points = points
        gaps = (miles_between(a, b) for a, b in pairwise(points))
        self._marks = list(accumulate(gaps, initial=0))
        drawn = self._marks[-1]
        self.length = drawn if length is None else length
        if length is not None and drawn > 0:
            self._marks = [mark * length / drawn for mark in self._marks]

    def point_at(self, mile: float) -> Point:
        if mile <= 0:
            return self.points[0]
        if mile >= self._marks[-1]:
            return self.points[-1]
        after = bisect_right(self._marks, mile)
        start, end = self._marks[after - 1], self._marks[after]
        share = (mile - start) / (end - start)
        a, b = self.points[after - 1], self.points[after]
        return (a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share)

    def between(self, start: float, end: float) -> list[Point]:
        first, last = bisect_right(self._marks, start), bisect_left(self._marks, end)
        return [self.point_at(start), *self.points[first:last], self.point_at(end)]

    def every(self, spacing: float) -> list[Point]:
        count = max(1, round(self.length / spacing))
        return [self.point_at(self.length * i / count) for i in range(count + 1)]
