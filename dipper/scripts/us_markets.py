#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Compile the read-only SQL lookup groups. Run uv run scripts/us_markets.py DIRECTORY.

Original Census files (www2.census.gov), all pinned below:
  programs-surveys/popest/datasets/2020-2024/metro/totals/cbsa-est2024-alldata.csv
  geo/docs/reference/codes2020/national_place_by_county2020.txt
  geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_cousub20_natl.txt
  geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_cousubs_national.zip

A ZCTA is an approximation, not a postal address. Retain every overlapping land
area, including non-metro territory (0), rather than assigning the largest share.
Connecticut switched from counties to planning regions after 2020: use towns there.
"""

import csv
import gzip
import hashlib
import io
import re
import sys
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

WYOMING = 56
PEOPLE = "cbsa-est2024-alldata.csv"
CITIES = "national_place_by_county2020.txt"
ZIPS = "tab20_zcta520_cousub20_natl.txt"
TOWNS = "2024_Gaz_cousubs_national.zip"
CHECKS = {
    PEOPLE: "8bb9e59c3193ce1fc4f1bd08308fe435b2840d0a80a521f51db99b4185d28ea0",
    CITIES: "9996494d33cf6ee4527491508aa1b8dae85dcff3a979886e19b0b375e5d06ec6",
    ZIPS: "406d2f1b11692a185e930e53f63a68951e5b64dbb7b0cf201a934a8e54aee27b",
    TOWNS: "5b9404979bdd978f6eaf6b37dc2bd995f9aedbdbfac1fe7c98c407bc1a337f75",
}
CORE = Path(__file__).resolve().parents[1] / "packages/core/src"
OUTPUT = CORE / "cubes"
COUNTIES = CORE / "geo/geo_counties.yml"
type Candidates = dict[str, set[tuple[str, str]]]


def verify(folder: Path, checks: dict[str, str]) -> None:
    """Refuse a file that differs from the pinned release."""
    for name, digest in checks.items():
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != digest:
            raise ValueError(name)


def write_rows(path: Path, rows: list[str]) -> None:
    """Compress the SQL rows. Without a timestamp, the same rows make the same file."""
    path.write_bytes(gzip.compress((",\n".join(rows) + "\n").encode(), mtime=0))


def metro_by_county(folder: Path) -> dict[str, str]:
    """Map a county to a metro only where the 2024 delineation names one."""
    with (folder / PEOPLE).open(encoding="latin1") as source:
        rows = list(csv.DictReader(source))
    metros = {row["CBSA"] for row in rows if row["LSAD"] == "Metropolitan Statistical Area"}
    return {r["STCOU"]: r["CBSA"] for r in rows if r["STCOU"] and r["CBSA"] in metros}


def _towns(folder: Path) -> dict[str, tuple[str, str]]:
    with ZipFile(folder / TOWNS) as archive, archive.open(archive.namelist()[0]) as source:
        rows = csv.DictReader(io.TextIOWrapper(source, encoding="latin1"), delimiter="\t")
        return {
            r["GEOID"][5:]: (r["GEOID"][:5], r["NAME"].removesuffix(" town"))
            for r in rows
            if r["USPS"] == "CT"
        }


def short_name(name: str) -> str:
    """Strip legal designations, not the City in Kansas City."""
    return re.sub(r" (?:CDP|city|town|village|borough|municipality)(?: \(balance\))?$", "", name)


def city_key(name: str) -> str:
    """Join on the short name in capitals, keeping its word boundaries."""
    return re.sub("[^A-Z0-9]+", " ", short_name(name).upper()).strip()


def _places(
    folder: Path, counties: dict[str, str], towns: dict[str, tuple[str, str]]
) -> tuple[Candidates, dict[str, str]]:
    places: Candidates = defaultdict(set)
    states: dict[str, str] = {}
    with (folder / CITIES).open(encoding="utf-8") as source:
        for row in csv.DictReader(source, delimiter="|"):
            state, fp = row["STATE"], row["STATEFP"]
            if int(fp) > WYOMING:
                continue
            states[fp] = state
            if state == "CT":
                continue
            code = counties.get(fp + row["COUNTYFP"], "0")
            key = city_key(row["PLACENAME"])
            places[state + ":" + key].add((state, code))
            if row["CLASSFP"] == "C8":
                short = re.split(r"[-/]| consolidated | metropolitan ", row["PLACENAME"])[0]
                places[state + ":" + city_key(short)].add((state, code))
    for county, town in towns.values():
        places["CT:" + city_key(town)].add(("CT", counties.get(county, "0")))
    return places, states


def _zips(
    folder: Path,
    counties: dict[str, str],
    towns: dict[str, tuple[str, str]],
    states: dict[str, str],
) -> Candidates:
    zips: Candidates = defaultdict(set)
    with (folder / ZIPS).open(encoding="utf-8-sig") as source:
        for row in csv.DictReader(source, delimiter="|"):
            zcta, sub = row["GEOID_ZCTA5_20"], row["GEOID_COUSUB_20"]
            state = states.get(sub[:2])
            if not zcta or not state or not int(row["AREALAND_PART"]):
                continue
            county = towns[sub[5:]][0] if state == "CT" else sub[:5]
            zips[zcta].add((state, counties.get(county, "0")))
    return zips


def _write(kind: str, candidates: Candidates, metros: dict[str, str]) -> None:
    # Each key appears once. Group shared outcomes to keep the VALUES expressions small.
    groups: dict[tuple[str, str, str], list[str]] = defaultdict(list)
    for key, options in sorted(candidates.items()):
        states = "|".join(sorted({s for s, _ in options}))
        codes = "|".join(sorted({metros.get(c, "0") for _, c in options}))
        counties = "|".join(sorted({c for _, c in options}))
        token = key.split(":")[-1]
        if not re.fullmatch(
            r"[A-Z0-9]+(?: [A-Z0-9]+)*" if kind == "cities" else r"[0-9]{5}", token
        ):
            raise ValueError(key)
        groups[states, codes, counties].append(token)
    rows = [
        f"('{s}','{c}','{fips}','{';'.join(keys)}')"
        for (s, c, fips), keys in sorted(groups.items())
    ]
    write_rows(OUTPUT / f"us-{kind}.sql.gz", rows)


def main(folder: Path) -> None:
    """Rebuild both lookups only from the reviewed Census vintages."""
    verify(folder, CHECKS)
    metros, towns = metro_by_county(folder), _towns(folder)
    counties = {
        code: code for code in re.findall(r"\('(\d{5})',", COUNTIES.read_text(encoding="utf-8"))
    }
    places, states = _places(folder, counties, towns)
    zips = _zips(folder, counties, towns, states)
    # County codes imply a state and either one metro or non-metro territory.
    areas = [
        f"('{fips}','{states[fips[:2]]}','{metros.get(fips, '0')}')" for fips in sorted(counties)
    ]
    write_rows(OUTPUT / "us-fips.sql.gz", areas)
    _write("cities", places, metros)
    _write("zips", zips, metros)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
