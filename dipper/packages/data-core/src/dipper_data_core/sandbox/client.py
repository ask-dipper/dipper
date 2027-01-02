"""The `dipper` module a script imports in a code run (concept/sandbox.md).

`dipper.call` runs a command as the person who asked, with their role and groups, and
`dipper.query` reads rows through query.run. With `show=True`, Dipper also puts its own copy of the
rows in the run's result, where they stay governed. `dipper.http` reaches an outside API through a
connection, and `dipper.mcp` uses an MCP server's tools, both in a saved function alone
(outside.py, servers.py). `dipper.function` returns a saved function, or
one Dipper ships, to call in the same run (concept/functions.md). `dipper.answer` sets the run's
answer: text, and at most one table, which the chat shows labeled Custom calculation.
"""

import math
from collections.abc import Mapping, Sequence
from datetime import date
from typing import Literal, Protocol, SupportsFloat

from pydantic import BaseModel, ConfigDict, JsonValue

from dipper_data_core.functions.library import function
from dipper_data_core.sandbox.outside import Http
from dipper_data_core.sandbox.pipe import Call, Cell, Column, Pipe, Table
from dipper_data_core.sandbox.servers import Server

__all__ = [
    "CommandFailedError",
    "Frame",
    "answer",
    "call",
    "function",
    "http",
    "mcp",
    "note",
    "query",
]


class CommandFailedError(Exception):
    """A command the script called failed, with Dipper's code and message."""

    def __init__(self, command: str, code: str, message: str) -> None:
        """Keep the code, such as forbidden, and Dipper's message."""
        super().__init__(f"{command} failed ({code}): {message}")
        self.code = code


class Frame(Protocol):
    """A table such as a pandas DataFrame, which gives its rows as records."""

    def to_dict(self, *, orient: Literal["records"]) -> Sequence[Mapping[str, object]]:
        """One mapping per row, keyed by column name."""
        ...


class _Run:
    """The pipe, and the answer the run returns at its end."""

    def __init__(self) -> None:
        self.pipe: Pipe | None = None
        self.given: JsonValue = None
        self.text: str | None = None
        self.table: Table | None = None


_run = _Run()


def connect(pipe: Pipe, given: JsonValue = None) -> None:
    """Start a run on this pipe, with what Dipper sent for it and no answer yet."""
    _run.pipe = pipe
    _run.given = given
    _run.text = None
    _run.table = None


def given() -> JsonValue:
    """What Dipper sent with the script, such as a function's tables."""
    return _run.given


def answered() -> tuple[str | None, Table | None]:
    """The run's answer so far: its text and its table."""
    return _run.text, _run.table


def call(command: str, command_input: Mapping[str, JsonValue] | None = None) -> JsonValue:
    """Run a command as the person and return its result, or raise CommandFailedError.

    A read or a draft edit runs now. A change that would ask the person first isn't run: its
    result says it was asked, and Dipper asks the person about it after the run.
    """
    return _send(Call(call=command, input=dict(command_input or {})))


def http(connection: str) -> Http:
    """An outside API, by the ID of a connection that connection.list gives.

    Dipper adds the key. A connection for reading refuses anything that could make a change. One for
    changes sends each one as the function makes it, when function.apply runs it, and gives the
    API's answer. function.run only lists them, up to where the function reads such an answer. It
    works only in a saved function.
    """
    return Http(connection, call)


def mcp(server: str) -> Server:
    """An MCP server the workspace added, by the ID that connection.list gives.

    Calls use the sign-in of whoever runs the function, and only tools set to Always allow. One that
    can make changes is called when function.apply runs the function, and function.run only lists
    it. It works only in a saved function.
    """
    return Server(server, call)


def note(body: str, *, run: str | None = None) -> None:
    """Do nothing. Saved functions from before may still call this, so it stays."""


def _send(message: Call) -> JsonValue:
    if _run.pipe is None:
        msg = "dipper.call works only inside a code run."
        raise RuntimeError(msg)
    _run.pipe.send(message)
    envelope = _run.pipe.reply()
    if envelope.error is not None:
        raise CommandFailedError(message.call, envelope.error.code, envelope.error.message)
    return envelope.result


class _Rows(BaseModel):
    model_config = ConfigDict(extra="ignore")

    rows: list[dict[str, Cell]]
    truncated: bool = False


# A calculation over part of the rows gives a wrong number that looks right.
_TOO_MANY = (
    "The query has more rows than a script can read, so Dipper gave none instead of part of them. "
    "Group or filter it, or calculate in the query with sql. To work on only the first rows, give "
    "the query a limit, or its sql a LIMIT."
)


def query(cube_query: Mapping[str, JsonValue], *, show: bool = False) -> list[dict[str, Cell]]:
    """Run a Cube query through query.run and return every row, one dict per row.

    A query with more rows than a script can read raises CommandFailedError, unless it sets a limit.

    With show, the run's result also holds the rows, unchanged by the script, so the numbers in
    them can be quoted as governed.
    """
    message = Call(call="query.run", input=dict(cube_query), show=True if show else None)
    found = _Rows.model_validate(_send(message))
    if found.truncated:
        raise CommandFailedError(message.call, "invalid_input", _TOO_MANY)
    return found.rows


def _is_missing(value: object) -> bool:
    """Whether it is None or pandas' own missing value, told by name so pandas isn't imported."""
    return value is None or type(value).__name__ in {"NaTType", "NAType"}


def cell(value: object) -> Cell:
    """A value a table cell can hold: times as ISO text, missing and infinite numbers as null."""
    if _is_missing(value):
        return None
    if isinstance(value, bool | int | str):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, date):
        return value.isoformat()
    scalar = _scalar(value)
    return str(value) if scalar is value else cell(scalar)


def _scalar(value: object) -> object:
    """A NumPy value as Python's own, and anything else as it is, such as an array of several."""
    item = getattr(value, "item", None)
    if not callable(item) or getattr(value, "size", 1) != 1:
        return value
    found = item()
    unit, astype = str(getattr(value, "dtype", "")), getattr(value, "astype", None)
    if (
        callable(astype)
        and isinstance(found, int)
        and unit in {"datetime64[ns]", "timedelta64[ns]"}
    ):
        # Python's own times have no nanoseconds, so NumPy gives these as a count of them.
        return _scalar(astype(unit.replace("[ns]", "[us]")))
    if isinstance(found, SupportsFloat) and type(found).__name__ == "longdouble":
        return float(found)
    # A long complex number has no Python type either.
    return value if type(found) is type(value) else found


type Kind = Literal["number", "string", "time", "boolean"]


def _kind(value: object) -> Kind:
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int | float):
        return "number"
    if isinstance(value, date):
        return "time"
    scalar = _scalar(value)
    return "string" if scalar is value else _kind(scalar)


def _column(name: str, values: list[object]) -> Column:
    kinds: set[Kind] = {_kind(value) for value in map(_scalar, values) if not _is_missing(value)}
    kind: Kind = kinds.pop() if len(kinds) == 1 else "string"
    return Column(name=name, title=name, type=kind)


def table_of(table: Frame | Sequence[Mapping[str, object]]) -> Table:
    """The rows as the pipe sends them, with each column's type read from its values."""
    records = table if isinstance(table, Sequence) else table.to_dict(orient="records")
    names = list(dict.fromkeys(str(name) for record in records for name in record))
    columns = [_column(name, [record.get(name) for record in records]) for name in names]
    rows = [{str(name): cell(value) for name, value in record.items()} for record in records]
    return Table(columns=columns, rows=rows)


def answer(
    text: str | None = None, table: Frame | Sequence[Mapping[str, object]] | None = None
) -> None:
    """Set the run's answer: text, and at most one table. A later call replaces both."""
    _run.text = text
    _run.table = None if table is None else table_of(table)
