"""A code run's first process (concept/sandbox.md): reads the script, runs it, and says how it went.

The script's prints go to a buffer, never to the pipe, so only the bridge writes lines Dipper reads.
An error in the script ends the run with its traceback, which Dipper hands back to the agent.
"""

import io
import runpy
import sys
import tempfile
import traceback
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from typing import IO, TYPE_CHECKING, Self

if TYPE_CHECKING:
    from types import TracebackType

from dipper_data_core.functions import library
from dipper_data_core.sandbox import client
from dipper_data_core.sandbox.pipe import Done, End, Pipe, sendable

# The most of what a script printed that goes back, so a loop of prints can't fill the reply.
PRINTED_LIMIT = 100_000


def _clipped(raw: str) -> str:
    text = sendable(raw)
    if len(text) <= PRINTED_LIMIT:
        return text
    return text[:PRINTED_LIMIT] + f"\n[Printed {len(text):,} characters; the rest is cut.]"


def _from_the_function(frames: traceback.StackSummary, error: BaseException) -> None:
    """In a function's run, drop Dipper's own frames before the function's first."""
    if isinstance(error, SyntaxError) and library.is_sent(error.filename or ""):
        frames.clear()
        return
    first = next((at for at, frame in enumerate(frames) if library.is_sent(frame.filename)), 0)
    del frames[:first]


class _Ending:
    """Puts what stopped the script into words, so the run still writes its last line."""

    def __init__(self, script: Path) -> None:
        self.error: str | None = None
        self._script = str(script)

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        _kind: type[BaseException] | None,
        error: BaseException | None,
        _trace: TracebackType | None,
    ) -> bool:
        if isinstance(error, SystemExit):
            if error.code is not None and error.code != 0:
                self.error = f"The script exited with {error.code}.\n"
            return True
        if isinstance(error, Exception):
            self.error = f"The script stopped with an error.\n{self._traceback(error)}"
            return True
        return False

    def _traceback(self, error: Exception) -> str:
        """The traceback from the script's own first frame, without the bridge's and runpy's."""
        trace = traceback.TracebackException.from_exception(error)
        frames = trace.stack
        while frames and frames[0].filename != self._script:
            frames.pop(0)
        if client.given() is not None:
            _from_the_function(frames, error)
        return "".join(trace.format())


def run(reader: IO[str], writer: IO[str], scratch: Path) -> None:
    """Run the script Dipper sends on the reader, and write each call and the end on the writer."""
    pipe = Pipe(reader, writer)
    script = scratch / "script.py"
    start = pipe.start()
    script.write_text(start.code)
    client.connect(pipe, start.given)
    library.stock(start.functions)
    sys.modules["dipper"] = client
    printed = io.StringIO()
    ending = _Ending(script)
    try:
        with ending, redirect_stdout(printed), redirect_stderr(printed):
            runpy.run_path(str(script), run_name="__main__")
    finally:
        text, table = client.answered()
        done = Done(
            printed=_clipped(printed.getvalue()),
            answer=text,
            table=table,
            error=None if ending.error is None else _clipped(ending.error),
        )
        pipe.end(End(done=done))


def main() -> None:
    """Run one script over standard input and output, in a scratch folder deleted after."""
    with tempfile.TemporaryDirectory() as scratch:
        run(sys.stdin, sys.stdout, Path(scratch))


if __name__ == "__main__":
    main()
