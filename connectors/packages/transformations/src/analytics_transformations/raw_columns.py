"""The raw columns the toolkit's dbt sources read, as ingestion declares them.

A raw column is declared once, in ingestion. ``raw_columns.json`` holds each
one's name and SQL type, built by ``scripts/raw_columns.py`` from ingestion's
schema snapshots, so the toolkit's source YAML names tables, not columns. A
source marked ``meta.connections`` also lists its column names, because
``union_connections()`` selects them by name; the rule here holds that list to
the file. A client's own sources declare their columns and types themselves.
"""

from collections.abc import Mapping
from pathlib import Path

from analytics_transformations.layer_dependencies import TOOLKIT_PROJECT
from analytics_transformations.manifest_values import (
    Problem,
    mapping,
    read_json,
    sequence,
)

RULE = "raw-columns"
_TOOLKIT_SOURCE = f"source.{TOOLKIT_PROJECT}."


def toolkit_columns() -> dict[str, dict[str, object]]:
    """Each raw table's column types by name, keyed by dbt source id."""
    found = mapping(read_json(Path(__file__).with_name("raw_columns.json")))
    return {
        f"{_TOOLKIT_SOURCE}{source}.{table}": mapping(columns)
        for source, tables in found.items()
        for table, columns in mapping(tables).items()
    }


def is_toolkit_source(key: str) -> bool:
    return key.startswith(_TOOLKIT_SOURCE)


def raw_column_problems(data: object) -> list[Problem]:
    """Every toolkit source table ingestion does not write, and every column
    list that differs from what it writes. dlt's own columns are optional."""
    manifest = mapping(data)
    entries = list(mapping(manifest.get("sources", {})).items())
    for key, values in mapping(manifest.get("disabled", {})).items():
        entries.extend((key, value) for value in sequence(values))
    written = toolkit_columns()
    found: list[Problem] = []
    for key, value in sorted(entries, key=lambda entry: entry[0]):
        if not is_toolkit_source(key):
            continue
        if key not in written:
            message = f"{key}: ingestion declares no such raw table"
            found.append(Problem(RULE, key, message))
            continue
        found.extend(
            Problem(RULE, key, f"{key}{message}")
            for message in _differences(mapping(value), written[key])
        )
    return found


def _differences(source: Mapping[str, object], written: dict[str, object]) -> list[str]:
    listed = mapping(source.get("columns", {})).keys()
    if not mapping(source.get("meta", {})).get("connections"):
        return [": leave its columns out; ingestion declares them"] if listed else []
    own = {name for name in written if not name.startswith("_dlt_")}
    return [
        *(f".{name}: not written by ingestion" for name in sorted(listed - written)),
        *(
            f".{name}: written by ingestion, not listed"
            for name in sorted(own - listed)
        ),
    ]
