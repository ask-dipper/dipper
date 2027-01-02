"""A code run's first process (concept/sandbox.md): reads the script, runs it, and says how it went.

The script's prints go to a buffer, never to the pipe, so only the bridge writes lines Dipper reads.
An error in the script ends the run with its traceback, which Dipper hands back to the agent.
"""

import io
import logging
import runpy
import sys
import tempfile
import traceback
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from typing import IO, TYPE_CHECKING, override

if TYPE_CHECKING:
    from types import TracebackType

from dipper_data_core.functions import library
from dipper_data_core.sandbox import client
from dipper_data_core.sandbox.pipe import Done, End, Pipe

type ExcInfo = (
    tuple[type[BaseException], BaseException, TracebackType | None] | tuple[None, None, None]
)

# The most of what a script printed that goes back, so a loop of prints can't fill the reply.
PRINTED_LIMIT = 100_000

logger = logging.getLogger("dipper.sandbox")


def _clipped(text: str) -> str:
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


class _ScriptTraceback(logging.Formatter):
    """A traceback from the script's own first frame, without the bridge's and runpy's."""

    def __init__(self, script: Path) -> None:
        super().__init__("%(message)s")
        self._script = str(script)

    @override
    def formatException(self, ei: ExcInfo) -> str:
        _kind, error, _trace = ei
        if error is None:
            return super().formatException(ei)
        trace = traceback.TracebackException.from_exception(error)
        frames = trace.stack
        while frames and frames[0].filename != self._script:
            frames.pop(0)
        if client.given() is not None:
            _from_the_function(frames, error)
        return "".join(trace.format()).rstrip("\n")


def _errors_to(buffer: IO[str], script: Path) -> logging.Handler:
    handler = logging.StreamHandler(buffer)
    handler.setFormatter(_ScriptTraceback(script))
    logger.handlers = [handler]
    logger.propagate = False
    return handler


def run(reader: IO[str], writer: IO[str], scratch: Path) -> None:
    """Run the script Dipper sends on the reader, and write each call and the end on the writer."""
    pipe = Pipe(reader, writer)
    script = scratch / "script.py"
    start = pipe.start()
    script.write_text(start.code)
    client.connect(pipe, start.given)
    library.stock(start.functions)
    sys.modules["dipper"] = client
    printed, errors = io.StringIO(), io.StringIO()
    _errors_to(errors, script)
    exit_code: object = None
    try:
        with redirect_stdout(printed), redirect_stderr(printed):
            runpy.run_path(str(script), run_name="__main__")
    except SystemExit as stop:
        exit_code = stop.code
    except BaseException:
        # Nothing that stops a script may pass for one that finished.
        logger.exception("The script stopped with an error.")
    finally:
        text, table = client.answered()
        error = errors.getvalue()
        if exit_code is not None and exit_code != 0:
            error += f"The script exited with {exit_code}.\n"
        done = Done(
            printed=_clipped(printed.getvalue()),
            answer=text,
            table=table,
            error=_clipped(error) if error else None,
        )
        pipe.send(End(done=done))


def main() -> None:
    """Run one script over standard input and output, in a scratch folder deleted after."""
    with tempfile.TemporaryDirectory() as scratch:
        run(sys.stdin, sys.stdout, Path(scratch))


if __name__ == "__main__":
    main()
