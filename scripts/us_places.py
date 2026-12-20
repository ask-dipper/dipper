#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["pyshp==2.3.1", "pyproj==3.7.2", "shapely==2.1.2"]
# ///
"""Generate public place identifiers and projected internal points. Never customer pins.

uv run scripts/us_places.py DIRECTORY
https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip
"""

import csv
import hashlib
import io
import re
import sys
from collections import Counter
from html import escape
from pathlib import Path
from zipfile import ZipFile

from metros import ALASKA, HAWAII, MAIN, PROJECTIONS, ROOT
from us_markets import city_key

SOURCE = "2024_Gaz_place_national.zip"
SHA = "cf262fc92b2326f7a8c62a89d156a60eb17d64d6d35f7a62310c43bb08972c06"
PARTS = 5


def _name(name: str) -> str:
    return re.sub(r" (?:CDP|city|town|village|borough|municipality)(?: \(balance\))?$", "", name)


def _key(row: dict[str, str]) -> str:
    return row["USPS"] + ":" + city_key(row["NAME"])


def _point(row: dict[str, str]) -> str:
    state = row["USPS"]
    layout = {"AK": ALASKA, "HI": HAWAII}.get(state, MAIN)
    _, scale, left, top = layout
    x, y = PROJECTIONS[layout].transform(float(row["INTPTLONG"]), float(row["INTPTLAT"]))
    name = escape(_name(row["NAME"]))
    return (
        f'<circle id="p{row["GEOID"]}" aria-label="{name}, {state}" '
        f'cx="{round(left + x / scale)}" cy="{round(top - y / scale)}" r="4"/>'
    )


def main(folder: Path) -> None:
    """A repeated name within a state has no name join key. Its FIPS still works."""
    source = folder / SOURCE
    if hashlib.sha256(source.read_bytes()).hexdigest() != SHA:
        raise ValueError(SOURCE)
    with ZipFile(source) as archive, archive.open(archive.namelist()[0]) as raw:
        rows = [
            r
            for r in csv.DictReader(
                (line.rstrip() for line in io.TextIOWrapper(raw, encoding="utf-8")), delimiter="\t"
            )
            if r["GEOID"][:2] <= "56"
        ]
    keys = Counter(_key(r) for r in rows)
    for i in range(PARTS):
        group = rows[i::PARTS]
        values = []
        for row in group:
            key = _key(row)
            token = f"'{key}'" if keys[key] == 1 else "NULL"
            name = _name(row["NAME"]).replace("'", "''")
            values.append(f"('{row['GEOID']}','{name}','{row['USPS']}',{token})")
        sql = ROOT / f"packages/core/src/cubes/us-places-{i}.sql"
        sql.write_text(",\n".join(values) + "\n", encoding="utf-8")
        svg = ROOT / f"packages/ui/src/client/components/kinds/us-places-{i}.svg"
        lines = [
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 630">',
            *map(_point, group),
            "</svg>",
            "",
        ]
        svg.write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
