"""The pipe between a run and Dipper: one JSON message per line, each way (concept/sandbox.md).

The run has no network. Dipper holds the container's standard input and output, so a command call
is a line the run writes, and Dipper's answer is the next line it reads.
"""

from threading import Lock
from typing import IO, Literal

from pydantic import BaseModel, ConfigDict, JsonValue

type Cell = str | int | float | bool | None


def sendable(text: str) -> str:
    """The text with half an emoji, which JSON's UTF-8 can't hold, as a question mark."""
    return text.encode("utf-8", "replace").decode("utf-8")


class _Message(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Start(_Message):
    """Dipper's first line: the script to run, the functions it uses, and what it is given."""

    code: str
    # The source of each saved function the script may use, by name.
    functions: dict[str, str] = {}
    given: JsonValue = None


class Failure(_Message):
    """Why a command call failed, as Dipper's envelope says."""

    code: str
    message: str


class Envelope(BaseModel):
    """A command's answer: its result, or why it failed. The run doesn't read its other fields."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    ok: bool
    result: JsonValue = None
    error: Failure | None = None


class Reply(_Message):
    """Dipper's answer to one call."""

    envelope: Envelope


class Call(_Message):
    """A command the script calls, with its input."""

    call: str
    input: dict[str, JsonValue]
    # Asks Dipper to put its own copy of a query's rows in the run's result. Left out when unset.
    show: Literal[True] | None = None


class Column(_Message):
    """One column of the table a script returns."""

    name: str
    title: str
    type: Literal["number", "string", "time", "boolean"]


class Table(_Message):
    """The one table a run may return, shaped as a query's result."""

    columns: list[Column]
    rows: list[dict[str, Cell]]


class Done(_Message):
    """The run's last line: what it printed, its answer, and the error that stopped it, if any."""

    printed: str
    answer: str | None = None
    table: Table | None = None
    error: str | None = None


class End(_Message):
    """The run's last line, which holds how it went."""

    done: Done


class PipeClosedError(Exception):
    """Dipper closed the pipe, so the run can't call commands any more."""


class Pipe:
    """Reads and writes the run's messages."""

    def __init__(self, reader: IO[str], writer: IO[str]) -> None:
        """Use the reader for Dipper's lines and the writer for the run's."""
        self._reader = reader
        self._writer = writer
        self._turn = Lock()

    def ask(self, message: Call) -> Envelope:
        """Write a call and read Dipper's answer to it.

        An answer doesn't say which call it is for, so the script's threads take turns.
        """
        with self._turn:
            self._write(message)
            return Reply.model_validate_json(self._line()).envelope

    def end(self, message: End) -> None:
        """Write the run's last line, once no call is waiting for its answer."""
        with self._turn:
            self._write(message)

    def _write(self, message: Call | End) -> None:
        self._writer.write(message.model_dump_json(exclude_none=True) + "\n")
        self._writer.flush()

    def _line(self) -> str:
        line = self._reader.readline()
        if line == "":
            raise PipeClosedError
        return line

    def start(self) -> Start:
        """Read the script Dipper sends first."""
        return Start.model_validate_json(self._line())
