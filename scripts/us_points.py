#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["pyshp==2.3.1", "shapely==2.1.2"]
# ///
"""Build conservative county interiors from 2024 TIGER/Line, not display polygons.

Run uv run scripts/us_points.py DIRECTORY with tl_2024_us_county.zip from
https://www2.census.gov/geo/tiger/TIGER2024/COUNTY/ and the cbsa-est2024-alldata.csv
used by us_markets.py. Coordinates are decimal degrees (NAD83).
"""

import hashlib
import math
import re
import sys
from collections import defaultdict
from itertools import pairwise
from pathlib import Path
from typing import TYPE_CHECKING

import shapefile
from shapely.geometry import box, shape
from shapely.prepared import prep
from us_markets import CHECKS, OUTPUT, PEOPLE, metro_by_county

if TYPE_CHECKING:
    from collections.abc import Iterator

    from shapely.geometry.base import BaseGeometry

TIGER = "tl_2024_us_county.zip"
SHA = "04e668d3502757c837c13444730547cd967f28a2c49aeffb873d1792ab2cb97b"
# Keep at least a small margin at the boundary. Optimize only the representation:
# no sampling, nearest centre, or inference from a generalized cartographic file.
SCALE = 2000
COUNTY_COUNT = 3144
MAX_STEPS = 512
PARTS = 8
SMALL = 0.025
MEDIUM = 0.08
LARGE = 0.3
MARGIN = 0.00005

type Edges = dict[int, list[tuple[float, float]]]
type Span = tuple[int, int, int]


def _edges(polygon: BaseGeometry, steps: int) -> Edges:
    # Project each boundary (including holes) onto each horizontal strip it crosses.
    # Only the gaps in that projection could possibly be safe across the strip.
    bands: Edges = defaultdict(list)
    parts = [polygon] if polygon.geom_type == "Polygon" else polygon.geoms
    for ring in (ring for part in parts for ring in (part.exterior, *part.interiors)):
        points = ring.coords
        for first, second in pairwise(points):
            (x, y), (u, v) = (first, second) if first[1] <= second[1] else (second, first)
            start, end = math.floor((y - MARGIN) * steps), math.floor((v + MARGIN) * steps)
            for band in range(start, end + 1):
                a, b = x, u
                if y < band / steps - MARGIN:
                    a = x + (u - x) * (band / steps - MARGIN - y) / (v - y)
                if v > (band + 1) / steps + MARGIN:
                    b = x + (u - x) * ((band + 1) / steps + MARGIN - y) / (v - y)
                bands[band].append((min(a, b), max(a, b)))
    return bands


def _inside(polygon: BaseGeometry, steps: int) -> Iterator[Span]:
    area = prep(polygon)
    for band, edges in sorted(_edges(polygon, steps).items()):
        left = -180.0
        for low, high in sorted(edges):
            if low > left:
                x = math.ceil((left + MARGIN) * SCALE)
                u = math.floor((low - MARGIN) * SCALE)
                if u > x and area.contains_properly(
                    box(x / SCALE, band / steps - MARGIN, u / SCALE, (band + 1) / steps + MARGIN)
                ):
                    yield band, x, u
            left = max(high, left)


def _steps(size: float) -> int:
    if size < SMALL:
        return MAX_STEPS
    if size < MEDIUM:
        return 256
    if size < LARGE:
        return 128
    return 64


def _row(code: str, state: str, metro: str, steps: int, spans: list[Span]) -> str:
    # Offsets within a county keep the SQL small enough for a read-only warehouse.
    origin = min(x for _, x, _ in spans)
    base = min(band for band, _, _ in spans)
    tokens = ";".join(f"{band - base}:{x - origin}:{u - origin}" for band, x, u in spans)
    return f"('{code}','{state}','{metro}',{steps},{origin},{base},'{tokens}')"


def _verify(lines: dict[int, list[tuple[int, int]]]) -> None:
    # Expand to the finest common grid before checking: a point may match at
    # most one span, even where neighboring counties use different resolutions.
    for intervals in lines.values():
        for (_, end), (start, _) in pairwise(sorted(intervals)):
            if end >= start:
                msg = "Overlapping interior spans"
                raise ValueError(msg)


def _write(rows: dict[str, str]) -> None:
    parts: list[list[str]] = [[] for _ in range(PARTS)]
    for i, key in enumerate(sorted(rows)):
        parts[i % PARTS].append(rows[key])
    for i, part in enumerate(parts):
        (OUTPUT / f"us-interiors-{i}.sql").write_text(",\n".join(part) + "\n", encoding="ascii")


def main(folder: Path) -> None:
    """Require a valid polygon and strictly interior coverage for every reference county."""
    source = folder / TIGER
    if hashlib.sha256(source.read_bytes()).hexdigest() != SHA:
        raise ValueError(TIGER)
    if hashlib.sha256((folder / PEOPLE).read_bytes()).hexdigest() != CHECKS[PEOPLE]:
        raise ValueError(PEOPLE)
    states = dict(
        re.findall(
            r"\('(\d{5})', .*?, '([A-Z]{2})',",
            (OUTPUT / "geo_counties.yml").read_text(encoding="utf-8"),
        )
    )
    metros = metro_by_county(folder)
    lines: dict[int, list[tuple[int, int]]] = defaultdict(list)
    rows = {}
    with shapefile.Reader(str(source)) as counties:
        for item in counties.iterShapeRecords():
            code = item.record.GEOID
            if code not in states:
                continue
            polygon = shape(item.shape)
            if not polygon.is_valid or code in rows:
                raise ValueError(code)
            steps = _steps(polygon.area)
            spans = list(_inside(polygon, steps))
            rows[code] = _row(code, states[code], metros.get(code, "0"), steps, spans)
            scale = MAX_STEPS // steps
            for band, x, u in spans:
                for line in range(band * scale, (band + 1) * scale):
                    lines[line].append((x, u))
    if rows.keys() != states.keys() or len(rows) != COUNTY_COUNT:
        msg = "Missing counties"
        raise ValueError(msg)
    _verify(lines)
    _write(rows)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
