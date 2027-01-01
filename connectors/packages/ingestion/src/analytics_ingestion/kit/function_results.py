"""Load one table of results another tool worked out (ADR 0122).

The tool leaves the table as a file in a folder this stack reads, and names
it to ``function_results_load``. The file is JSON, one value a line: first
``{"columns": [{"name": ..., "type": ...}], "rows": <count>}``, then each row
as a list of its values in the columns' order. It is read a row at a time, so
a large table takes no more memory than a small one.

The load replaces ``raw_functions.<table>``, each column with the type the
file gives it, so a column that is empty one day keeps its type. A column
that comes with another type than before fails the load and leaves the rows.
"""

import json
import re
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TextIO, cast

import dlt
from analytics_client_config import RESULTS_SOURCE, raw_dataset_name
from dlt.common.data_types import TDataType
from dlt.common.schema.typing import TTableSchemaColumns

from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.writes import open_writes

# Names the folder; unset where no tool leaves results, and then no job is.
FOLDER_VARIABLE = "ANALYTICS_FUNCTION_RESULTS"
# A file is named by an ID, never by a path.
RESULT = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
# dlt keeps these names as they are, so what the file says is what a model reads.
NAME = re.compile(r"[a-z][a-z0-9]*(?:_[a-z0-9]+)*")
MAX_NAME = 64
BATCH = 500
TYPES: Mapping[str, TDataType] = {
    "number": "double",
    "string": "text",
    "boolean": "bool",
    "time": "timestamp",
}


class ResultRefused(Exception):
    """The file can't be loaded; the message quotes none of its values."""


@dataclass(frozen=True)
class Header:
    columns: Mapping[str, TDataType]
    rows: int


@dataclass(frozen=True)
class Loaded:
    dataset: str
    table: str
    rows: int


def _named(name: object) -> bool:
    return (
        isinstance(name, str)
        and len(name) <= MAX_NAME
        and NAME.fullmatch(name) is not None
    )


def _line(file: TextIO) -> object:
    try:
        return cast(object, json.loads(file.readline()))
    except ValueError:
        raise ResultRefused("The result's file is cut off or isn't JSON.") from None


def _header(file: TextIO) -> Header:
    found = _line(file)
    refused = ResultRefused("The result's first line doesn't give its columns.")
    if not isinstance(found, dict):
        raise refused
    given = cast(dict[str, object], found)
    listed, rows = given.get("columns"), given.get("rows")
    if not isinstance(listed, list) or not listed or not isinstance(rows, int):
        raise refused
    columns: dict[str, TDataType] = {}
    for column in cast(list[object], listed):
        if not isinstance(column, dict):
            raise refused
        said = cast(dict[str, object], column)
        name, kind = said.get("name"), TYPES.get(str(said.get("type")))
        if not isinstance(name, str) or not _named(name) or kind is None:
            raise ResultRefused(
                "A column needs a name in lowercase letters, digits and "
                f"underscores and one of the types {', '.join(TYPES)}."
            )
        if name in columns:
            raise ResultRefused(f"The result has two columns named {name}.")
        columns[name] = kind
    if rows < 1:
        raise ResultRefused("The result has no rows, which would empty the table.")
    return Header(columns, rows)


def _rows(file: TextIO, header: Header) -> Iterator[list[dict[str, object]]]:
    batch: list[dict[str, object]] = []
    for number in range(1, header.rows + 1):
        row = _line(file)
        if not isinstance(row, list):
            raise ResultRefused(f"Row {number} of the result isn't a list.")
        values = cast(list[object], row)
        if len(values) != len(header.columns):
            raise ResultRefused(f"Row {number} doesn't have a value for each column.")
        batch.append(dict(zip(header.columns, values, strict=True)))
        if len(batch) == BATCH:
            yield batch
            batch = []
    if file.readline():
        raise ResultRefused("The result has more rows than it says.")
    if batch:
        yield batch


def _check(path: Path) -> Header:
    """Read the whole file before the warehouse is touched."""
    with path.open(encoding="utf-8") as file:
        header = _header(file)
        for _ in _rows(file, header):
            pass
    return header


def _types_kept(
    known: TTableSchemaColumns, columns: Mapping[str, TDataType], table: str
) -> None:
    for name, kind in columns.items():
        before = known.get(name, {}).get("data_type")
        if before is not None and before != kind:
            raise ResultRefused(
                f"{table}.{name} held {before} and now comes as {kind}. Give the "
                "column another name, or its old type."
            )


def load_result(env: Mapping[str, str], table: str, result: str) -> Loaded:
    """Replace ``table`` with the file ``result`` names."""
    if not _named(table):
        raise ResultRefused(
            "A table's name is lowercase letters, digits and single underscores, "
            f"at most {MAX_NAME} characters."
        )
    if RESULT.fullmatch(result) is None:
        raise ResultRefused("The result isn't named by an ID.")
    path = Path(env[FOLDER_VARIABLE]) / f"{result}.jsonl"
    if not path.is_file():
        raise ResultRefused("The result's file is gone. Work the result out again.")
    header = _check(path)
    dataset = raw_dataset_name(RESULTS_SOURCE)
    pipeline = target(env, RESULTS_SOURCE).pipeline(RESULTS_SOURCE, dataset)
    # A package an earlier run left would put its older rows here first.
    pipeline.sync_destination()
    if pipeline.has_pending_data:
        pipeline.abort_packages()
    writes = open_writes(pipeline)
    if pipeline.default_schema_name and table in pipeline.default_schema.tables:
        known = pipeline.default_schema.get_table_columns(table)
        _types_kept(known, header.columns, table)

    def rows() -> Iterator[list[dict[str, object]]]:
        with path.open(encoding="utf-8") as file:
            header = _header(file)
            yield from _rows(file, header)

    hints: TTableSchemaColumns = {
        name: {"name": name, "data_type": kind, "nullable": True}
        for name, kind in header.columns.items()
    }
    _ = writes.run(
        dlt.resource(
            rows,
            name=table,
            write_disposition="replace",
            columns=hints,
            # Otherwise dlt puts a value that doesn't fit in a column of its own.
            schema_contract={"data_type": "freeze"},
        )
    )
    return Loaded(dataset, table, header.rows)
