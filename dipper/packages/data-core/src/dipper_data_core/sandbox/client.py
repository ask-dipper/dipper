"""The `dipper` module a script imports in a code run (concept/sandbox.md).

`dipper.call` runs a command as the person who asked, with their role and groups, and
`dipper.query` reads rows through query.run. With `show=True`, Dipper also puts its own copy of the
rows in the run's result, where they stay governed. `dipper.function` returns a saved function, or
one Dipper ships, to call in the same run (concept/functions.md). `dipper.answer` sets the run's
answer: text, and at most one table, which the chat shows labeled Analysis.
"""

import math
from collections.abc import Mapping, Sequence
from typing import Literal, Protocol

from pydantic import BaseModel, ConfigDict, JsonValue

from dipper_data_core.functions.library import function
from dipper_data_core.sandbox.pipe import Call, Cell, Column, Pipe, Table, sendable

__all__ = ["CommandFailedError", "Frame", "answer", "call", "function", "query"]


class CommandFailedError(Exception):
    """A command the script called failed, with Dipper's code and message."""

    def __init__(self, command: str, code: str, message: str) -> None:
        """Keep the code, such as forbidden, and Dipper's message."""
        super().__init__(f"{command} failed ({code}): {message}")
        self.code = code


class Index(Protocol):
    """The labels of a frame's rows, such as the groups of a groupby."""

    @property
    def names(self) -> Sequence[object]:
        """A name per level, or None for a level without one."""
        ...

    def set_names(self, names: Sequence[object]) -> Index:
        """The same labels under other names, one per level."""
        ...

    def to_frame(self, *, index: Literal[False]) -> Frame:
        """The labels as a frame of their own, one column per level."""
        ...


class Frame(Protocol):
    """A table such as a pandas DataFrame, which gives its rows as records."""

    @property
    def index(self) -> Index:
        """The labels of its rows, which its records leave out."""
        ...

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


def _send(message: Call) -> JsonValue:
    if _run.pipe is None:
        msg = "dipper.call works only inside a code run."
        raise RuntimeError(msg)
    envelope = _run.pipe.ask(message)
    if envelope.error is not None:
        raise CommandFailedError(message.call, envelope.error.code, envelope.error.message)
    return envelope.result


class _Rows(BaseModel):
    model_config = ConfigDict(extra="ignore")

    rows: list[dict[str, Cell]]


def query(cube_query: Mapping[str, JsonValue], *, show: bool = False) -> list[dict[str, Cell]]:
    """Run a Cube query through query.run and return its rows, one dict per row.

    With show, the run's result also holds the rows, unchanged by the script, so the numbers in
    them can be quoted as governed.
    """
    message = Call(call="query.run", input=dict(cube_query), show=True if show else None)
    return _Rows.model_validate(_send(message)).rows


def _plain(value: object) -> object:
    """A NumPy number as Python's own, and a missing value (NaN, or pandas' NaT and NA) as None."""
    item = getattr(value, "item", None)
    found: object = item() if callable(item) else value
    # The names stand in for the types, since a script may never import pandas.
    missing = type(found).__name__ in {"NaTType", "NAType"}
    return None if missing or (isinstance(found, float) and math.isnan(found)) else found


def cell(value: object) -> Cell:
    """A value a table cell can hold: times as ISO text, numbers that aren't finite as null."""
    value = _plain(value)
    if value is None or isinstance(value, bool | int):
        return value
    if isinstance(value, str):
        return sendable(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    isoformat = getattr(value, "isoformat", None)
    return str(isoformat()) if callable(isoformat) else sendable(str(value))


type Kind = Literal["number", "string", "time", "boolean"]


def _kind(value: object) -> Kind:
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int | float):
        return "number"
    return "time" if callable(getattr(value, "isoformat", None)) else "string"


def _column(name: str, values: list[object]) -> Column:
    kinds: set[Kind] = {_kind(value) for value in values if value is not None}
    kind: Kind = kinds.pop() if len(kinds) == 1 else "string"
    return Column(name=name, title=name, type=kind)


def _level_names(names: Sequence[object]) -> dict[str, str]:
    """The named levels of an index by position. A name used twice gets its position added."""
    found: dict[str, str] = {}
    for level, name in enumerate(names):
        if name is not None:
            text = str(name)
            found[str(level)] = f"{text} {level + 1}" if text in found.values() else text
    return found


def _records(frame: Frame) -> Sequence[Mapping[str, object]]:
    """The frame's rows, with the labels of a named index first. A column of the same name wins."""
    rows = frame.to_dict(orient="records")
    names = _level_names(frame.index.names)
    if not names:
        return rows
    # A groupby by year and month of one date names both levels alike, which to_frame refuses.
    positions = [str(level) for level in range(len(frame.index.names))]
    labels = frame.index.set_names(positions).to_frame(index=False).to_dict(orient="records")
    return [
        {name: label[level] for level, name in names.items()}
        | {str(name): value for name, value in row.items()}
        for label, row in zip(labels, rows, strict=True)
    ]


def table_of(table: Frame | Sequence[Mapping[str, object]]) -> Table:
    """The rows as the pipe sends them, with each column's type read from its values."""
    found = table if isinstance(table, Sequence) else _records(table)
    records = [{sendable(str(name)): _plain(value) for name, value in row.items()} for row in found]
    names = list(dict.fromkeys(name for record in records for name in record))
    columns = [_column(name, [record.get(name) for record in records]) for name in names]
    rows = [{name: cell(value) for name, value in record.items()} for record in records]
    return Table(columns=columns, rows=rows)


def answer(
    text: object = None, table: Frame | Sequence[Mapping[str, object]] | None = None
) -> None:
    """Set the run's answer: text, and at most one table. A later call replaces both."""
    # Scripts aren't type checked. A wrong type fails here, at the script's own line.
    if text is not None and not isinstance(text, str):
        msg = f"dipper.answer takes text, not {type(text).__name__}."
        raise TypeError(msg)
    _run.text = None if text is None else sendable(text)
    _run.table = None if table is None else table_of(table)
