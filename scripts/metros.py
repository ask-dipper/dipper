#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["pyshp==2.3.1", "pyproj==3.7.2", "shapely==2.1.2"]
# ///
"""Rebuild the starter Cube model and SVG artwork together. No runtime downloads.

Run uv run scripts/metros.py DIRECTORY with the four original Census releases from
https://www2.census.gov/geo/tiger/GENZ2024/shp/ and
https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/metro/totals/.
Use the population series' universe (50 states and DC), not the additional Puerto Rico
boundaries. Never join population estimates from one vintage to another vintage's map.
"""

import csv
import hashlib
import sys
from html import escape
from pathlib import Path
from typing import TYPE_CHECKING

import shapefile
from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import transform

if TYPE_CHECKING:
    from collections.abc import Iterator

    from shapely.geometry.base import BaseGeometry

ROOT = Path(__file__).resolve().parents[1]
METROS = "cb_2024_us_cbsa_5m.zip"
COUNTIES = "cb_2024_us_county_5m.zip"
STATES = "cb_2024_us_state_5m.zip"
PEOPLE = "cbsa-est2024-alldata.csv"
CHECKSUMS = {
    COUNTIES: "a867f8734059b45d1d54a0ba56189dd7e73c42eb451418fa56de44c35232614b",
    METROS: "94b5bdbb8990eabb66e9c1450731858607e2c02489bcf669f546aa477b9caca8",
    STATES: "c9db0e395c11a1f94a8017fde4f4c7cbee1dca6eb37ba8f1ccaab927df70885f",
    PEOPLE: "8bb9e59c3193ce1fc4f1bd08308fe435b2840d0a80a521f51db99b4185d28ea0",
}

# Albers, with Alaska and Hawaii inset below the Pacific coast. Metros and states use
# exactly the same transformation. Coordinates in metres; the viewport is 1000 x 630.
MAIN = (5070, 4900, 508, 655)
ALASKA = (3338, 16500, 142, 640)
HAWAII = (32604, 4900, 154, 1025)
MIN_VERTICES = 3
PROJECTIONS = {
    layout: Transformer.from_crs(4269, layout[0], always_xy=True)
    for layout in (MAIN, ALASKA, HAWAII)
}


def _rings(geometry: BaseGeometry) -> Iterator[list[tuple[float, float]]]:
    if geometry.geom_type == "Polygon":
        for ring in (geometry.exterior, *geometry.interiors):
            yield list(ring.coords)
    else:
        for part in geometry.geoms:
            yield from _rings(part)


def _path(geometry: BaseGeometry, region: str) -> str:
    layout = {"AK": ALASKA, "HI": HAWAII}.get(region, MAIN)
    _, scale, left, top = layout
    return _draw(transform(PROJECTIONS[layout].transform, geometry), scale, left, top)


def _draw(geometry: BaseGeometry, scale: float, left: float, top: float) -> str:
    projected = geometry.simplify(scale * 0.55)
    paths = []
    for ring in _rings(projected):
        points = [(round(left + x / scale), round(top - y / scale)) for x, y in ring[:-1]]
        if len(set(points)) >= MIN_VERTICES:
            paths.append("M" + " ".join(f"{x},{y}" for x, y in points) + "Z")
    return "".join(paths)


def _artwork(folder: Path, names: dict[str, str]) -> str:
    lines = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 630" fill-rule="evenodd">']
    with shapefile.Reader(str(folder / STATES)) as states:
        for item in states.iterShapeRecords():
            if item.record.STATEFP <= "56":
                path = _path(shape(item.shape), item.record.STUSPS)
                r = item.record
                lines.append(
                    f'<path id="s{r.STUSPS}" data-fips="{r.STATEFP}" '
                    f'aria-label="{escape(r.NAME)}" d="{path}"/>'
                )
    paths = {}
    with shapefile.Reader(str(folder / METROS)) as metros:
        for item in metros.iterShapeRecords():
            code = item.record.GEOID
            if code in names:
                paths[code] = _path(shape(item.shape), names[code][-2:])
    for code, name in names.items():
        if not paths[code]:
            raise ValueError(code)
        lines.append(f'<path id="m{code}" aria-label="{escape(name)}" d="{paths[code]}"/>')
    return "\n".join([*lines, "</svg>", ""])


def _county_art(folder: Path, out: Path) -> None:
    # Fit every state's counties into a fresh viewport. These paths are for rendering
    # only, never for deciding which county contains a customer's location.
    by_state: dict[str, list[tuple[str, str, BaseGeometry]]] = {}
    with shapefile.Reader(str(folder / COUNTIES)) as counties:
        for item in counties.iterShapeRecords():
            r = item.record
            if r.STATEFP > "56":
                continue
            layout = {"02": ALASKA, "15": HAWAII}.get(r.STATEFP, MAIN)
            area = transform(PROJECTIONS[layout].transform, shape(item.shape))
            by_state.setdefault(r.STATEFP, []).append((r.GEOID, r.NAMELSAD, area))
    groups: dict[int, list[str]] = {}
    for state, areas in sorted(by_state.items()):
        bounds = [area.bounds for _, _, area in areas]
        x, y, right, top = zip(*bounds, strict=True)
        scale = max((max(right) - min(x)) / 975, (max(top) - min(y)) / 605)
        left = 500 - (min(x) + max(right)) / (2 * scale)
        offset = 315 + (min(y) + max(top)) / (2 * scale)
        lines = groups.setdefault(int(state) // 10, [])
        _, national, west, north = {"02": ALASKA, "15": HAWAII}.get(state, MAIN)
        ratio = scale / national
        # The national view reuses each local outline with an inverse viewport transform.
        lines.append(
            f'<g id="s{state}" transform="translate({west - left * ratio:.4f} '
            f'{north - offset * ratio:.4f}) scale({ratio:.7f})">'
        )
        for code, name, area in sorted(areas):
            path = _draw(area, scale, left, offset)
            if not path:
                raise ValueError(code)
            lines.append(f'<path id="c{code}" aria-label="{escape(name)}" d="{path}"/>')
        lines.append("</g>")
    for group, paths in groups.items():
        lines = [
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 630">',
            *paths,
            "</svg>",
            "",
        ]
        (out / f"us-counties-{group}.svg").write_text("\n".join(lines), encoding="utf-8")


def _model(rows: list[dict[str, str]]) -> str:
    values = []
    for row in rows:
        name = row["NAME"].replace("'", "''")
        old, recent = int(row["POPESTIMATE2020"]), int(row["POPESTIMATE2024"])
        values.append(f"        ('{row['CBSA']}', '{name}', {old}, {recent})")
    sql = ",\n".join(values)
    template = """# US Census Bureau population estimates, Vintage 2024. See scripts/metros.py.
# Join an existing five-digit metro CBSA code many-to-one. ZIP codes are not CBSA codes.
cubes:
  - name: geo
    title: US metros
    meta: { reference: { id: us_metros, version: 1, vintage: 2024 } }
    description: One row per metropolitan statistical area in the 50 states and DC.
    sql: |-
      SELECT * FROM (VALUES
@values@
      ) AS markets(metro_code, metro, population_2020, population_2024)
    dimensions:
      - name: metro_code
        title: Metro code
        description: Five-digit metropolitan CBSA code for US maps.
        sql: metro_code
        type: string
        primary_key: true
        public: true
      - name: metro
        title: Metro area
        sql: metro
        type: string
      - name: population_2020
        title: Residents in 2020
        description: July 1, 2020 Census estimate. Group by metro, never sum across orders.
        sql: population_2020
        type: number
      - name: population_2024
        title: Residents in 2024
        description: July 1, 2024 Census estimate. Group by metro, never sum across orders.
        sql: population_2024
        type: number
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
"""
    return template.replace("@values@", sql)


def main(folder: Path) -> None:
    """Verify every input before replacing either part of the reference release."""
    for file, digest in CHECKSUMS.items():
        if hashlib.sha256((folder / file).read_bytes()).hexdigest() != digest:
            raise ValueError(file)
    with (folder / PEOPLE).open(encoding="latin1", newline="") as source:
        rows = [r for r in csv.DictReader(source) if r["LSAD"] == "Metropolitan Statistical Area"]
    names = {r["CBSA"]: r["NAME"] for r in rows}
    if len(rows) != len(names):
        raise ValueError(PEOPLE)
    svg = _artwork(folder, names)
    model = _model(rows)
    (ROOT / "packages/core/src/cubes/geo.yml").write_text(model, encoding="utf-8")
    (ROOT / "fixtures/client/model/cubes/geo.yml").write_text(model, encoding="utf-8")
    art = ROOT / "packages/ui/src/client/components/kinds/us-metros.svg"
    _county_art(folder, art.parent)
    art.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
