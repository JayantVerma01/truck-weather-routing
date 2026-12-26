"""The grid of forecast points behind the heatmap."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from math import cos, floor, hypot, radians

from .geo import MILES_PER_DEGREE_LAT, MeasuredLine, Point
from .risk import heat_values
from .services.weather import Forecast, round_point

FORECAST_HOURS = 48
MAX_NODES = 150
MIN_RADIUS_MILES = 6
MAX_RADIUS_MILES = 30

# Heat values run from 0 to 5. Sending them as whole numbers keeps the response small.
HEAT_SCALE = 50


@dataclass(frozen=True)
class Grid:
    """A regular lat/lon grid that keeps only the nodes needed to shade the corridor."""

    south: float
    west: float
    lat_step: float
    lon_step: float
    radius_miles: float
    nodes: list[tuple[int, int]]  # row, column

    @property
    def points(self) -> list[Point]:
        return [
            (self.south + row * self.lat_step, self.west + column * self.lon_step)
            for row, column in self.nodes
        ]


def build_grid(lines: Sequence[MeasuredLine], max_nodes: int = MAX_NODES) -> Grid:
    """Cover every route with the finest grid that stays within max_nodes."""
    longest = max(line.length for line in lines)
    radius = max(MIN_RADIUS_MILES, min(MAX_RADIUS_MILES, longest * 0.04))
    spacing = radius / 2
    while True:
        grid = _grid_with_spacing(lines, radius, spacing)
        if len(grid.nodes) <= max_nodes:
            return grid
        spacing *= 1.15


def _grid_with_spacing(lines: Sequence[MeasuredLine], radius: float, spacing: float) -> Grid:
    samples = [point for line in lines for point in line.every(max(spacing, radius) / 2)]
    south = min(lat for lat, _ in samples)
    west = min(lon for _, lon in samples)
    middle = (south + max(lat for lat, _ in samples)) / 2
    lat_step = spacing / MILES_PER_DEGREE_LAT
    lon_step = lat_step / cos(radians(middle))

    # Work in units of grid cells. A cell matters if any part of it is within reach.
    reach = radius / spacing
    span = floor(reach) + 1
    cells = set()
    for lat, lon in samples:
        y, x = (lat - south) / lat_step, (lon - west) / lon_step
        for row in range(floor(y) - span, floor(y) + span + 1):
            for column in range(floor(x) - span, floor(x) + span + 1):
                gap_y = max(row - y, 0, y - row - 1)
                gap_x = max(column - x, 0, x - column - 1)
                if hypot(gap_x, gap_y) <= reach:
                    cells.add((row, column))

    corners = {(row + r, column + c) for row, column in cells for r in (0, 1) for c in (0, 1)}
    first_row = min(row for row, _ in corners)
    first_column = min(column for _, column in corners)
    return Grid(
        south=south + first_row * lat_step,
        west=west + first_column * lon_step,
        lat_step=lat_step,
        lon_step=lon_step,
        radius_miles=radius,
        nodes=sorted((row - first_row, column - first_column) for row, column in corners),
    )


def build_heatmap(
    grid: Grid, forecasts: dict[Point, Forecast], departure: datetime, load_lb: float
) -> dict:
    """Heat values for every node at each hour from departure to 48 hours later."""
    layers: dict[str, list[list[int]]] = {"wind": [], "rain": [], "snow": []}
    at_nodes = [forecasts[round_point(point)] for point in grid.points]
    for hour in range(FORECAST_HOURS + 1):
        moment = departure + timedelta(hours=hour)
        values = [heat_values(forecast.at(moment), load_lb) for forecast in at_nodes]
        for layer, column in zip(layers.values(), zip(*values, strict=True), strict=True):
            layer.append([round(value * HEAT_SCALE) for value in column])
    return {
        "south": grid.south,
        "west": grid.west,
        "lat_step": grid.lat_step,
        "lon_step": grid.lon_step,
        "radius_miles": round(grid.radius_miles, 1),
        "nodes": grid.nodes,
        "scale": HEAT_SCALE,
        "layers": layers,
    }
