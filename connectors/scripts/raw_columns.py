"""Build the raw columns that transformations reads from ingestion's snapshots.

Ingestion owns raw tables. Its schema snapshots
(``packages/ingestion/tests/fixtures/raw_schema/<source>.json``) list every
column it declares, and a package test keeps them equal to the declarations.
This script writes each one's name and SQL type, by source and table, to
``raw_columns.json`` in the transformations package, so a raw column is
declared once, in ingestion. The model checks hold each toolkit dbt source to
that file, and the client check builds its empty raw tables from it.

Run from anywhere: ``python3 scripts/raw_columns.py [--write] [root]``.
"""

import json
import sys
from pathlib import Path
from typing import cast

from generated import main

COLUMNS = "packages/transformations/src/analytics_transformations/raw_columns.json"
SNAPSHOTS = Path("packages/ingestion/tests/fixtures/raw_schema")
# dlt type -> the type its column has in a local raw file.
TYPES = {"timestamp": "timestamp with time zone"} | {
    name: name for name in ("text", "bigint", "double", "bool", "date", "json")
}
# The columns dlt adds to a table, and to one it unpacks from a parent's list.
ROOT = {"_dlt_id": "text", "_dlt_load_id": "text"}
CHILD = {
    "_dlt_id": "text",
    "_dlt_list_idx": "bigint",
    "_dlt_parent_id": "text",
    "_dlt_root_id": "text",
}

Hints = dict[str, object]
Tables = dict[str, dict[str, Hints]]


def sql_type(place: str, hints: Hints) -> str:
    kind = hints.get("data_type")
    if kind == "decimal":
        return f"decimal({hints['precision']}, {hints['scale']})"
    if not isinstance(kind, str) or kind not in TYPES:
        raise ValueError(f"{place}: name the SQL type of {kind!r} in raw_columns.py")
    return TYPES[kind]


def table_columns(place: str, table: str, columns: dict[str, Hints]) -> dict[str, str]:
    own = {name: sql_type(f"{place}.{name}", hints) for name, hints in columns.items()}
    if table.startswith("_dlt_"):
        return own
    return own | (CHILD if "__" in table else ROOT)


def build(root: Path) -> dict[str, str]:
    found = {
        path.stem: {
            table: table_columns(f"{path.stem}.{table}", table, columns)
            for table, columns in cast(Tables, json.loads(path.read_text())).items()
        }
        for path in (root / SNAPSHOTS).glob("*.json")
    }
    return {COLUMNS: json.dumps(found, indent=1, sort_keys=True) + "\n"}


if __name__ == "__main__":
    sys.exit(main("raw_columns.py", build, sys.argv[1:]))
