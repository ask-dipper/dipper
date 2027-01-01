"""Loads saved functions by name and runs one (concept/functions.md).

Dipper sends the source of the function and of each one it uses with the run, so a run has only
those. A function is a Python file whose docstring says what it does and whose `run` does it. Its
annotations are checked when it is called from outside Python, and `RETURNS`, when it has one, says
which columns each table it returns must have.
"""

import inspect
import math
from typing import TYPE_CHECKING, cast

import pandas as pd
from pydantic import BaseModel, ConfigDict, JsonValue, TypeAdapter, ValidationError, validate_call

from dipper_data_core.functions import library
from dipper_data_core.functions.support import InputProblemError
from dipper_data_core.sandbox import client
from dipper_data_core.sandbox.outside import ReplyNeededError
from dipper_data_core.sandbox.pipe import Cell, Column, Table

if TYPE_CHECKING:
    from collections.abc import Mapping


class Sent(BaseModel):
    """A table as Dipper sends it, a column at a time, which is far smaller than rows."""

    model_config = ConfigDict(extra="forbid")

    columns: list[Column]
    values: list[list[Cell]]


class Given(BaseModel):
    """What Dipper asks of one run: the function, its tables, and its other arguments."""

    model_config = ConfigDict(extra="forbid")

    name: str
    tables: dict[str, Sent] = {}
    params: dict[str, JsonValue] = {}
    # Only load it, to find mistakes in the file.
    check: bool = False
    # Send back every row, for a result that is written to the warehouse.
    whole: bool = False


class Returned(BaseModel):
    """What a function returned, by kind. A table is a DataFrame, and anything else is a value."""

    summary: str | None = None
    warnings: list[str] = []
    values: dict[str, JsonValue] = {}
    tables: dict[str, Table] = {}
    # The tables with more rows than are here.
    cut: list[str] = []
    # What the caller got wrong, in place of a result.
    problem: str | None = None
    # A dry run stopped where the function needs the reply to a change it didn't send.
    waits: bool = False


# The most rows of one table that go back. A pipeline of functions passes whole tables on.
MOST_ROWS = 10_000
# The most of a result that is written to the warehouse, as many as a function can be given.
WHOLE_ROWS = 200_000

VALUE = TypeAdapter(dict[str, JsonValue])


def frame_of(table: Sent) -> pd.DataFrame:
    """The rows as a DataFrame, with times as times and numbers as numbers."""
    named = zip(table.columns, table.values, strict=True)
    return pd.DataFrame({column.name: _typed(column, values) for column, values in named})


def _typed(column: Column, values: list[Cell]) -> pd.Series:
    if column.type == "time":
        return pd.to_datetime(pd.Series(values, dtype="object"), format="ISO8601")
    if column.type == "number":
        return pd.to_numeric(pd.Series(values, dtype="object"))
    return pd.Series(values, dtype="object")


def _plain(value: object) -> object:
    """A value as JSON has it: NumPy numbers as Python's, and a number that isn't finite as null."""
    if isinstance(value, dict):
        entries = cast("dict[object, object]", value)
        return {str(key): _plain(each) for key, each in entries.items()}
    if isinstance(value, list | tuple | set):
        return [_plain(each) for each in cast("list[object]", value)]
    tolist = getattr(value, "tolist", None)
    if callable(tolist) and not isinstance(value, pd.Timestamp):
        return _plain(tolist())
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if value is None or isinstance(value, bool | int | float | str):
        return value
    return client.cell(value)


def returned(result: object, shapes: object = None, most: int = MOST_ROWS) -> Returned:
    """Sort what a function returned into its summary, warnings, tables, and other values."""
    if isinstance(result, pd.DataFrame):
        parts: dict[str, object] = {"result": result}
    elif isinstance(result, dict):
        parts = {str(key): each for key, each in cast("dict[object, object]", result).items()}
    else:
        parts = {"result": result}
    tables = {key: each for key, each in parts.items() if isinstance(each, pd.DataFrame)}
    _check_shapes(tables, shapes)
    rest = {key: _plain(each) for key, each in parts.items() if key not in tables}
    summary, warnings = rest.pop("summary", None), rest.pop("warnings", None)
    long = [
        f"{key} has {len(each):,} rows. Only the first {most:,} are here."
        for key, each in tables.items()
        if len(each) > most
    ]
    return Returned(
        summary=None if summary is None else str(summary),
        warnings=[str(each) for each in cast("list[object]", warnings or [])] + long,
        values=VALUE.validate_python(rest),
        tables={key: _sendable(each, most) for key, each in tables.items()},
        cut=[key for key, each in tables.items() if len(each) > most],
    )


def _sendable(frame: pd.DataFrame, most: int) -> Table:
    """The table's first rows, with every kind of missing value as null."""
    first = frame.head(most).astype(object)
    records = first.where(first.notna(), None).to_dict(orient="records")
    table = client.table_of([{str(key): each for key, each in row.items()} for row in records])
    known = {str(name): frame.iloc[:, at] for at, name in enumerate(frame.columns)}
    columns = [
        column.model_copy(update={"type": _empty_type(known[column.name])})
        if all(row[column.name] is None for row in table.rows)
        else column
        for column in table.columns
    ]
    # A table with no rows still has its columns.
    empty = [Column(name=str(name), title=str(name), type="string") for name in frame.columns]
    return Table(columns=columns or empty, rows=table.rows)


def _empty_type(values: pd.Series) -> client.Kind:
    """The type of a column with no values, which only the DataFrame knows."""
    if pd.api.types.is_bool_dtype(values):
        return "boolean"
    if pd.api.types.is_numeric_dtype(values):
        return "number"
    return "time" if pd.api.types.is_datetime64_any_dtype(values) else "string"


def _check_shapes(tables: Mapping[str, pd.DataFrame], shapes: object) -> None:
    if not isinstance(shapes, dict):
        return
    for name, columns in cast("dict[str, list[str]]", shapes).items():
        if name not in tables:
            msg = f"RETURNS lists a table named {name}, but run returned none."
            raise InputProblemError(msg)
        missing = [column for column in columns if column not in tables[name].columns]
        if missing:
            msg = f"RETURNS lists {', '.join(missing)} in {name}, but run left it out."
            raise InputProblemError(msg)


def _asked_wrong(name: str, run: library.Run, error: ValidationError) -> str:
    """The arguments that don't fit, and what the function takes."""
    wrong = "; ".join(
        f"{'.'.join(str(part) for part in each['loc'])}: {each['msg']}"
        for each in error.errors(include_url=False, include_input=False, include_context=False)
    )
    return f"{name} can't take that. {wrong}. It is run{inspect.signature(run)}."


def execute(given: Given) -> Returned:
    """Run the function, or say what the caller got wrong."""
    try:
        module = library.module(given.name)
        run = cast("library.Run", module.run)
        checked = validate_call(config=ConfigDict(arbitrary_types_allowed=True))(run)
        if given.check:
            return Returned()
        arguments = {name: frame_of(each) for name, each in given.tables.items()}
        try:
            result = checked(**arguments, **given.params)
        except ValidationError as error:
            if error.title != getattr(run, "__name__", None):
                raise
            return Returned(problem=_asked_wrong(given.name, run, error))
        most = WHOLE_ROWS if given.whole else MOST_ROWS
        return returned(result, getattr(module, "RETURNS", None), most)
    except InputProblemError as error:
        return Returned(problem=str(error))
    except ReplyNeededError:
        return Returned(waits=True)


def main() -> None:
    """Run what Dipper sent with this run, and answer with what came back, as JSON."""
    result = execute(Given.model_validate(client.given()))
    client.answer(result.model_dump_json())
