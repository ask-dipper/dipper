"""Honor long API waits across independent readers without holding a worker.

The source's state folder holds key-scoped route groups and UTC deadlines,
not API keys, URLs, query strings, response text or progress through a load.
Short limits still belong to the HTTP client's normal retry policy.
"""

import sqlite3
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast

from requests import Response


class RateLimited(RuntimeError):
    def __init__(self, retry_at: datetime) -> None:
        self.retry_at = retry_at
        super().__init__(
            f"API rate limit reached. Retry at or after {retry_at.isoformat()}."
        )


def from_failure(error: BaseException) -> RateLimited | None:
    """Find the original refusal inside dlt's extraction errors."""
    cause: BaseException | None = error
    seen: set[int] = set()
    while cause is not None and id(cause) not in seen:
        if isinstance(cause, RateLimited):
            return cause
        seen.add(id(cause))
        cause = cause.__cause__ or cause.__context__
    return None


@dataclass(frozen=True)
class Quota:
    """One provider's wait policy. Group names are fixed by the connector."""

    path: Path | None
    group: Callable[[str], str]
    max_wait: int

    def check(self, url: str) -> None:
        """On a later attempt, refuse only this API's affected resource."""
        if self.path is None or not self.path.exists():
            return
        deadline = _deadline(self.path, self.group(url), None)
        if deadline is not None and deadline > datetime.now(UTC):
            raise RateLimited(deadline)

    def observe(self, url: str, response: Response) -> None:
        """The provider sends an integer number of seconds on a 429."""
        if response.status_code != 429:
            return
        raw = response.headers.get("Retry-After", "").strip()
        if not (raw.isascii() and raw.isdigit()):
            return
        digits = raw.lstrip("0") or "0"
        if len(digits) > 9:
            response.close()
            raise ValueError("Invalid API rate limit duration")
        wait = int(digits)
        if wait <= self.max_wait:
            return
        response.close()
        until = datetime.now(UTC) + timedelta(seconds=wait)
        if self.path is not None:
            until = _deadline(self.path, self.group(url), until) or until
        raise RateLimited(until)


def _deadline(path: Path, group: str, until: datetime | None) -> datetime | None:
    """Parallel 429s may extend a wait, never shorten it. The first reader
    can see a new database file just before the first writer creates the table."""
    if until is not None:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        _ = db.execute(
            "create table if not exists waits (scope text primary key, until_utc real)"
        )
        if until is not None:
            _ = db.execute(
                "insert into waits values (?, ?) on conflict (scope) do update "
                "set until_utc = max(until_utc, excluded.until_utc)",
                (group, until.timestamp()),
            )
        row = cast(
            tuple[float] | None,
            db.execute(
                "select until_utc from waits where scope = ?", (group,)
            ).fetchone(),
        )
        return datetime.fromtimestamp(row[0], UTC) if row else None
