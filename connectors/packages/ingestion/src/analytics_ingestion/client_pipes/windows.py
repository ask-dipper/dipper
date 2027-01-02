"""How a pipe's resource asks its API for some days (ADR 0113).

A resource with ``incremental`` is read by day, as a source's windowed
tables are: each run asks for the days it loads, and nothing keeps a cursor.

.. code-block:: yaml

    incremental:
      cursor_path: updated_at
      start_param: updated_after
      end_param: updated_before
      initial_value: "2024-01-01T00:00:00Z"

``initial_value`` is the first day of history, and shows how the API writes a
time: a date, a date and time, or a Unix time in seconds or milliseconds.
Each run writes its own bounds the same way. ``lag`` keeps dlt's meaning, how
far back to read again: days for a date, seconds for a time.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from math import ceil, inf
from typing import cast

from analytics_ingestion.client_pipes.values import PipeError, mapping
from analytics_ingestion.kit.windowed import local_days

DAY = re.compile(r"\d{4}-\d\d-\d\d")
TIME = re.compile(
    r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?P<fraction>\.\d{3}|\.\d{6})?"
    r"(?P<zone>Z|[+-]\d\d:\d\d)?"
)
# A Unix time from 1973 on, in seconds or in milliseconds. A smaller number
# is an ID or a page, which says nothing about days.
SECONDS = range(10**8, 10**11)
MILLISECONDS = range(10**11, 10**14)
DAY_SECONDS = 24 * 60 * 60

Bound = str | int


@dataclass(frozen=True)
class Window:
    """The field and the parameters a resource reads its days by."""

    cursor_path: str
    initial_value: Bound
    start_param: str | None = None
    end_param: str | None = None
    lag: float = 0

    @property
    def whole_days(self) -> bool:
        """Whether the API takes dates, with no time of day."""
        value = self.initial_value
        return isinstance(value, str) and DAY.fullmatch(value) is not None

    @property
    def first_day(self) -> date:
        value = self.initial_value
        if isinstance(value, str):
            return datetime.fromisoformat(value).date()
        seconds = value / 1000 if value in MILLISECONDS else value
        return datetime.fromtimestamp(seconds, UTC).date()

    @property
    def rerun_days(self) -> int:
        """Days before the current one that a scheduled run reads again."""
        return max(1, ceil(self.lag if self.whole_days else self.lag / DAY_SECONDS))

    def bounds(self, start: datetime, end: datetime, zone: str) -> tuple[Bound, Bound]:
        """``[start, end)`` as the API writes a time. For whole days, the end
        is the day after the last, in ``zone``: an API that includes its end
        date answers with a day too many, which merges."""
        if self.whole_days:
            first, last = local_days(start, end, zone)
            return first.isoformat(), (last + timedelta(days=1)).isoformat()
        return self._written(start), self._written(end)

    def _written(self, moment: datetime) -> Bound:
        example = self.initial_value
        if not isinstance(example, str):
            scale = 1000 if example in MILLISECONDS else 1
            return int(moment.timestamp() * scale)
        form = TIME.fullmatch(example)
        assert form is not None  # ``window`` refuses any other form
        zone = datetime.fromisoformat(example).tzinfo or UTC
        fraction = form["fraction"]
        precision = {None: "seconds", 4: "milliseconds", 7: "microseconds"}[
            None if fraction is None else len(fraction)
        ]
        text = (
            moment.astimezone(zone)
            .replace(tzinfo=None)
            .isoformat(sep=example[10], timespec=precision)
        )
        return text + (form["zone"] or "")


def _initial(value: object, where: str) -> Bound:
    problem = PipeError(
        f"{where}.initial_value must be the first day to load, as the API writes "
        'a time: a date such as "2024-01-01", a time such as '
        '"2024-01-01T00:00:00Z", or a Unix time. A resource that pages by '
        "anything else leaves incremental out and is read whole"
    )
    if isinstance(value, bool) or not isinstance(value, str | int):
        raise problem
    if isinstance(value, int):
        if value not in SECONDS and value not in MILLISECONDS:
            raise problem
        return value
    if not DAY.fullmatch(value) and not TIME.fullmatch(value):
        raise problem
    try:
        _ = datetime.fromisoformat(value)
    except ValueError:
        raise problem from None
    return value


def _text(found: Mapping[str, object], key: str, where: str) -> str | None:
    value = found.get(key)
    if value is not None and not (isinstance(value, str) and value):
        raise PipeError(f"{where}.{key} must be text")
    return value


def window(value: object, where: str, *, params: bool) -> Window:
    """Parse a resource's ``incremental``. ``params`` says whether it may name
    the request's parameters, as a resource with an endpoint does."""
    found = mapping(value, where)
    allowed = ["cursor_path", "initial_value", "lag"]
    if params:
        allowed += ["start_param", "end_param"]
    if set(found) - set(allowed):
        raise PipeError(f"{where} may set only {', '.join(sorted(allowed))}")
    path = _text(found, "cursor_path", where)
    if path is None:
        raise PipeError(f"{where}.cursor_path must name the field the API filters on")
    lag = found.get("lag", 0)
    if isinstance(lag, bool) or not isinstance(lag, int | float) or not 0 <= lag < inf:
        raise PipeError(f"{where}.lag must be a number, 0 or more")
    return Window(
        path,
        _initial(found.get("initial_value"), where),
        _text(found, "start_param", where),
        _text(found, "end_param", where),
        lag,
    )


START = re.compile(r"\{incremental\.(start|last|initial)_value\}")
END = re.compile(r"\{incremental\.end_value\}")


def names_start(window: Window, endpoint: object) -> bool:
    """Whether a request for ``endpoint`` says where its days start."""
    return window.start_param is not None or START.search(repr(endpoint)) is not None


def names_end(window: Window, endpoint: object) -> bool:
    return window.end_param is not None or END.search(repr(endpoint)) is not None


def _filled(value: object, bounds: tuple[Bound, Bound]) -> object:
    if isinstance(value, str):
        start = START.sub(str(bounds[0]), value)
        return END.sub(str(bounds[1]), start)
    if isinstance(value, dict):
        items = cast(dict[str, object], value).items()
        return {key: _filled(item, bounds) for key, item in items}
    if isinstance(value, list):
        return [_filled(item, bounds) for item in cast(list[object], value)]
    return value


def endpoint_between(
    endpoint: Mapping[str, object], window: Window, bounds: tuple[Bound, Bound]
) -> dict[str, object]:
    """``endpoint`` asking for ``bounds`` as plain parameters, so dlt keeps no
    cursor: a run may read any days, in any order."""
    plain = {key: value for key, value in endpoint.items() if key != "incremental"}
    filled = cast(dict[str, object], _filled(plain, bounds))
    names = (window.start_param, window.end_param)
    asked = {name: bound for name, bound in zip(names, bounds, strict=True) if name}
    params = {**mapping(filled.get("params") or {}, "params"), **asked}
    return {**filled, "params": params} if params else filled
