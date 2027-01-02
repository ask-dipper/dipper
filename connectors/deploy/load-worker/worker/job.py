"""One job for the host: a JSON line in, log lines and one result line out.

It knows nothing of runs, retries or queues. Its input is its lifeline: the
host closes it to cancel, and a host that dies closes it too. The read then
stops before its next request, and the process ends within GRACE either way.
"""

import json
import logging
import os
import sys
import threading
import time
from collections.abc import Callable

from guard import Guard

GRACE = 3
STAGED = {"roster"}
STOP = threading.Event()


class Out:
    """The host's end of stdout. Nothing else may print there."""

    def __init__(self) -> None:
        self._file = os.fdopen(os.dup(1), "w", encoding="utf-8")
        self._lock = threading.Lock()
        os.dup2(2, 1)

    def say(self, **line: object) -> None:
        with self._lock:
            try:
                self._file.write(json.dumps(line) + "\n")
                self._file.flush()
            except BrokenPipeError:
                STOP.set()


class Progress(logging.Handler):
    """The kit's own progress lines, which hold counts and table names only."""

    def __init__(self, out: Out) -> None:
        super().__init__(logging.INFO)
        self._out = out

    def emit(self, record: logging.LogRecord) -> None:
        self._out.say(log=record.getMessage())


def lifeline() -> None:
    """Nothing follows the request, so this read returns only at the end."""
    sys.stdin.read()
    STOP.set()
    time.sleep(GRACE)
    os._exit(1)


def operation(job: dict) -> Callable[[dict], object]:
    if job["op"] == "describe":
        from settings import describe

        return describe
    if job["source"] in STAGED:
        import staged as kind
    else:
        import direct as kind
    allowed = {"claim", "read", "publish", "revoke", "cleanup", "loaded"}
    if job["op"] not in allowed:
        raise ValueError("operation")
    return getattr(kind, job["op"])


def explained(error: BaseException | None) -> dict:
    """An error's own words, only where the kit wrote them for people.
    Anything else may quote a response, so the host hears just its kind."""
    from analytics_ingestion.kit.oauth import OAuthReauthRequired
    from analytics_ingestion.kit.prune import PruneRefused
    from analytics_ingestion.kit.quota import RateLimited
    from analytics_ingestion.kit.windowed import Explained
    from settings import Refused

    if isinstance(error, (OAuthReauthRequired, PruneRefused, RateLimited, Refused)):
        return {"message": str(error), "final": True}
    return {"message": str(error)} if isinstance(error, Explained) else {}


def main() -> None:
    out = Out()
    job = json.loads(sys.stdin.readline())
    threading.Thread(target=lifeline, daemon=True).start()
    progress = logging.getLogger("analytics_ingestion.progress")
    progress.setLevel(logging.INFO)
    progress.addHandler(Progress(out))
    with Guard() as attempt:
        from analytics_ingestion.kit.stopping import stoppable

        with stoppable(STOP.is_set):
            out.say(result=operation(job)(job))
    if attempt.failure:
        at = [f"{name}:{line}" for name, line in attempt.places[-2:]]
        out.say(error=attempt.failure, at=at, **explained(attempt.error))


if __name__ == "__main__":
    main()
    # A reader thread of a stopped load mustn't hold the process open.
    os._exit(0)
