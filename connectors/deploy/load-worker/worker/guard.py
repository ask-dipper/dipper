"""The one place the worker catches any error, so no message is logged or saved."""

from __future__ import annotations

import os
import traceback
from types import TracebackType
from typing import Self


class Guard:
    """Catch an error in the block and keep only its type and where it happened.

    Source, warehouse and database clients put requests, rows and connection
    details in their messages. Check ``failure`` after the block.
    """

    failure: str | None = None
    # Only for a caller that knows which kinds of error are safe to quote.
    error: BaseException | None = None
    places: tuple[tuple[str, int | None], ...] = ()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> bool:
        if kind is None or not issubclass(kind, Exception):
            return False
        self.failure = kind.__name__
        self.error = error
        self.places = tuple(
            (os.path.basename(frame.filename), frame.lineno)
            for frame in traceback.extract_tb(trace)[-6:]
        )
        return True
