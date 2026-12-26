"""The days a scheduled tick reads besides its usual ones (``kit.partitioned``,
Recovery): a day in the look-back whose read stopped short, and a day never
read after a table's first loaded day, however old (``plan.gap_start``), and
how a tick splits them into runs."""

from collections.abc import Iterable, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass

import dagster as dg

from analytics_ingestion.kit.incremental import complete_days
from analytics_ingestion.kit.plan import (
    Materialized,
    Plan,
    gap_start,
    materialized_days,
)
from analytics_ingestion.kit.reads import WEEKLY_RERUN_DAYS


@dataclass(frozen=True)
class TickDays:
    """Daily partitions through a scheduled tick and the plan for reading them."""

    daily: dg.DailyPartitionsDefinition
    keys: Sequence[str]
    plan: Plan

    @property
    def span_days(self) -> int:
        """Even a today-only refresh must find interrupted reads throughout
        the look-back, including the day before the usual reread."""
        return max(
            self.plan.days_per_run, self.plan.refresh_rerun_days + 1, WEEKLY_RERUN_DAYS
        )

    def _first(self, rerun_days: int) -> str:
        return self.keys[max(0, len(self.keys) - 1 - rerun_days)]

    def daily_audit_range(
        self, instance: dg.DagsterInstance, windowed: Iterable[dg.AssetKey]
    ) -> tuple[str, str]:
        """One bounded reread. Older gaps are the refresh's responsibility."""
        first = self._first(self.plan.rerun_days)
        if len(self.keys) == 1:
            return first, first
        _, recovery = _lookback(instance, self, materialized_days(instance, windowed))
        if recovery is not None:
            first = min(first, recovery)
        before = max(self.plan.days_per_run, self.plan.rerun_days)
        start = self.keys.index(first)
        return first, self.keys[min(len(self.keys) - 1, start + before)]

    def refresh_ranges(
        self,
        instance: dg.DagsterInstance,
        windowed: Iterable[dg.AssetKey],
        *,
        narrow: bool,
    ) -> list[tuple[str, str]]:
        """Read through today, with a separate repair run when needed.
        Prioritize a partial day before it ages out of the look-back, even
        when an older gap has to wait another tick."""
        rerun = 0 if narrow else self.plan.refresh_rerun_days
        first = self._first(rerun)
        before = max(self.plan.days_per_run, rerun)
        loaded = materialized_days(instance, windowed)
        short, recent = _lookback(instance, self, loaded)
        if short is not None and short < first:
            if len(self.keys) - 1 - self.keys.index(short) > before:
                return _spans(self.keys, first, short, before)
            first = short
        gap = gap_start(instance, self.daily, loaded, self.keys)
        repair = min((day for day in (gap, recent) if day is not None), default=None)
        return _spans(self.keys, first, repair, before)


def _lookback_days(days: TickDays, partitions: AbstractSet[str]) -> Sequence[str]:
    """Days before today to check for a table that has started loading.
    A read just before the look-back starts recovery at its beginning.
    Otherwise the table needs a read in the window, even if only today.
    With no earlier history, start at its first read unless the window
    reaches the source's configured first day."""
    start = max(0, len(days.keys) - 1 - days.span_days)
    recent = days.keys[start:-1]
    if not recent or (start and days.keys[start - 1] in partitions):
        return recent
    first = min(
        (day for day in partitions if recent[0] <= day <= days.keys[-1]),
        default=None,
    )
    if first is None:
        return ()
    if not start or any(day < recent[0] for day in partitions):
        return recent
    return [day for day in recent if day >= first]


def _lookback(
    instance: dg.DagsterInstance, days: TickDays, loaded: Materialized
) -> tuple[str | None, str | None]:
    """The first partial day and the first day needing any recovery in the
    look-back. One check of the latest reads finds both, excluding today."""
    partial: list[str] = []
    needed: list[str] = []
    for key, partitions in loaded.items():
        candidates = _lookback_days(days, partitions)
        complete = complete_days(instance, days.daily, key, candidates)
        missing = [day for day in candidates if day not in complete]
        needed.extend(missing)
        partial.extend(day for day in missing if day in partitions)
    return min(partial, default=None), min(needed, default=None)


def _spans(
    keys: Sequence[str], first: str, repair: str | None, before: int
) -> list[tuple[str, str]]:
    """The day ranges one tick reads: ``first`` through today, and from
    ``repair`` when that earlier day still needs reading. One range when it
    spans at most ``before`` days besides its first. Otherwise a range of that
    many from ``repair``, ending before ``first``, and then the usual one: a
    gap fills oldest first while every tick still reads today."""
    today = len(keys) - 1
    if repair is None or repair >= first:
        return [(first, keys[today])]
    start = keys.index(repair)
    if today - start <= before:
        return [(repair, keys[today])]
    end = min(start + before, keys.index(first) - 1)
    return [(repair, keys[end]), (first, keys[today])]
