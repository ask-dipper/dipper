"""Stop a read between two requests, for a caller that can cancel a load.

Every source built on ``kit.http.retrying_session`` asks before each request,
retries included. A request already sent still finishes, and so does writing
rows already read, so a caller must still refuse to publish a canceled load.

The session keeps the question from when it is opened, because dlt may send
its requests from another thread. Open sessions inside ``stoppable``.
"""

from collections.abc import Callable, Generator
from contextlib import contextmanager
from contextvars import ContextVar

_asked: ContextVar[Callable[[], bool] | None] = ContextVar("stop", default=None)


class Stopped(Exception):
    """The caller canceled this load."""


@contextmanager
def stoppable(asked: Callable[[], bool]) -> Generator[None]:
    """Stop the reads started in this block once ``asked`` answers true."""
    held = _asked.set(asked)
    try:
        yield
    finally:
        _asked.reset(held)


def stop_asked() -> Callable[[], bool] | None:
    """The question of the block around this call, if any."""
    return _asked.get()


def was_stopped(error: BaseException | None) -> bool:
    """Whether ``Stopped`` is the cause of ``error``, which dlt wraps."""
    while error is not None and not isinstance(error, Stopped):
        error = error.__cause__ or error.__context__
    return error is not None
