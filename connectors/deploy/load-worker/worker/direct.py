"""Any source with a declaration, written to its raw tables as Dagster does.

The same planning, load, load record and coverage claim as ``kit.partitioned``.
A stopped read can leave rows that the next read of those days writes again,
and the load record never counts them, so nothing here needs a receipt.
"""

from __future__ import annotations

import os
from dataclasses import replace
from datetime import UTC, datetime, time
from typing import NamedTuple
from zoneinfo import ZoneInfo

import dagster as dg
from analytics_client_config import load as load_config
from analytics_ingestion.defs.sources import configured_source, source_plan
from analytics_ingestion.kit import coverage, incremental, windowed
from analytics_ingestion.kit.claims import DaysRead, claim_through
from analytics_ingestion.kit.load_record import LoadRecord, open_record
from analytics_ingestion.kit.partitioned import EPOCH
from analytics_ingestion.kit.plan import (
    Days,
    Plan,
    loaded_days,
    snapshot_keys,
    table_keys,
    windowed_keys,
)
from analytics_ingestion.kit.record_loads import (
    Loaded,
    record_days,
    record_snapshots,
)
from analytics_ingestion.kit.recovery import TickDays
from settings import Refused, listed


class Opened(NamedTuple):
    source: windowed.WindowedSource
    plan: Plan
    # None for a source that reads every table whole.
    days: Days | None
    first: datetime

    @property
    def dated(self) -> Days:
        if self.days is None:
            raise Refused("This load reads its tables whole, so it keeps no days.")
        return self.days

    @property
    def windowed(self) -> dict[str, dg.AssetKey]:
        return self.days.windowed if self.days else {}

    @property
    def refreshed(self) -> dict[str, dg.AssetKey]:
        """The tables kept by day that the daily refresh reads."""
        weekly = self.days.weekly if self.days else frozenset()
        return {n: k for n, k in self.windowed.items() if k not in weekly}

    @property
    def snapshots(self) -> dict[str, dg.AssetKey]:
        return snapshot_keys(self.source, self.plan.slots.weekly)


def open_source(name: str) -> Opened:
    config = load_config(os.environ)
    declared, connection, options = listed(config, name)
    source = configured_source(config, os.environ, declared, connection)
    plan = source_plan(declared, options, source)
    if copy := os.environ.get("LOAD_COPY"):
        # A trial: the same reads into raw tables and a load record of its own.
        source = replace(source, name=f"{copy}_{name}")
    if plan.first_day is None:
        return Opened(source, plan, None, EPOCH)
    zone = config.reporting_time_zone
    daily = dg.DailyPartitionsDefinition(
        start_date=plan.first_day.isoformat(), timezone=zone, end_offset=1
    )
    keys = windowed_keys(source)
    weekly = frozenset(k for n, k in keys.items() if n in plan.slots.weekly)
    days = Days(daily, plan.rerun_days, keys, plan.days_per_run, weekly)
    first = datetime.combine(plan.first_day, time(), ZoneInfo(zone)).astimezone(UTC)
    return Opened(source, plan, days, first)


def ready() -> LoadRecord:
    record = open_record(os.environ)
    if record.imported_at() is None:
        raise Refused("The record of loaded days lacks this stack's history.")
    return record


class Chosen(NamedTuple):
    """The whole tables a run reads, those it reads by day, and which days."""

    snapshots: list[str]
    windowed: list[str]
    spans: list[tuple[str, str]]


def _audited(opened: Opened, now: datetime) -> Chosen:
    """What ``kit.partitioned_schedules`` gives a weekly audit."""
    slots = opened.plan.slots
    windowed = [name for name in opened.windowed if name in slots.weekly_days]
    snapshots = [name for name in snapshot_keys(opened.source) if name in slots.weekly]
    if not windowed:
        return Chosen(snapshots, [], [])
    daily = opened.dated.daily
    ticks = TickDays(daily, daily.get_partition_keys(current_time=now), opened.plan)
    only_weekly = [opened.windowed[n] for n in windowed if n in slots.weekly]
    span = ticks.weekly_audit_range(ready(), only_weekly)
    return Chosen(snapshots, windowed, [span])


def _refreshed(opened: Opened, job: dict, now: datetime) -> Chosen:
    snapshots = list(opened.snapshots) if job.get("first") is None else []
    windowed = list(opened.refreshed)
    return Chosen(snapshots, windowed, _spans(opened, job, now) if windowed else [])


def _spans(opened: Opened, job: dict, now: datetime) -> list[tuple[str, str]]:
    daily = opened.dated.daily
    keys = daily.get_partition_keys(current_time=now)
    if (first := job.get("first")) is None:
        ticks = TickDays(daily, keys, opened.plan)
        return ticks.refresh_ranges(ready(), opened.refreshed.values(), narrow=False)
    last = job["last"]
    if first not in keys or last not in keys or first > last:
        raise Refused("Those days are outside this load's history.")
    return [(first, last)]


def claim(job: dict) -> dict:
    """What this run reads, fixed once so that a retry reads the same."""
    opened = open_source(job["source"])
    now = datetime.now(UTC).replace(microsecond=0)
    audit = job.get("audit") is True
    chosen = _audited(opened, now) if audit else _refreshed(opened, job, now)
    parts: list[dict] = []
    snapshots, spans = chosen.snapshots, chosen.spans
    if snapshots:
        kept = all(opened.source.table(n).keep_history for n in snapshots)
        start = EPOCH if kept else opened.first
        parts.append(_part(snapshots, start, now))
    for first, last in spans:
        daily = opened.dated.daily
        start = daily.time_window_for_partition_key(first).start.astimezone(UTC)
        end = daily.time_window_for_partition_key(last).end.astimezone(UTC)
        part = _part(chosen.windowed, start, min(end, now))
        scheduled = job.get("origin") == "schedule" and not audit
        live = scheduled and (first, last) == spans[-1]
        parts.append({**part, "span": [first, last], "live": live})
    return {"parts": parts}


def _part(tables: list[str], start: datetime, end: datetime) -> dict:
    return {"tables": tables, "start": start.isoformat(), "end": end.isoformat()}


def read(job: dict) -> dict:
    opened, part = open_source(job["source"]), job["part"]
    window = (
        datetime.fromisoformat(part["start"]),
        datetime.fromisoformat(part["end"]),
    )
    asked: windowed.RefreshWindow | tuple[datetime, datetime] = window
    if part.get("live"):
        earlier = incremental.retry_from(window, opened.dated.daily.start)
        asked = windowed.RefreshWindow(window, earlier)
    try:
        facts = windowed.load(opened.source, os.environ, asked, part["tables"])
    except windowed.Incomplete as partial:
        return {
            "facts": partial.metadata,
            "tables": partial.saved,
            "incomplete": str(partial),
        }
    return {"facts": facts, "tables": part["tables"]}


def publish(job: dict) -> dict:
    """Record what the read wrote. Days count only once this has happened."""
    opened, part, staged = open_source(job["source"]), job["part"], job["staged"]
    tables, facts = staged["tables"], staged["facts"]
    done = Loaded(opened.source.name, tables, facts, job["token"])
    record = ready()
    end = datetime.fromisoformat(part["end"])
    claimed: datetime | None = None
    if (span := part.get("span")) is not None:
        days_read = DaysRead((span[0], span[1]), tables, facts, end)
        if "incomplete" not in staged:
            held = opened.snapshots
            holding = [k for n, k in held.items() if not opened.source.table(n).prunes]
            claimed = claim_through(opened.dated, holding, record, days_read)
        if tables:
            record_days(done, opened.dated.daily, days_read.span)
    elif tables:
        record_snapshots(done)
        if not opened.windowed and "incomplete" not in staged:
            others = [k for n, k in opened.snapshots.items() if n not in tables]
            claimed = incremental.held_back_snapshots(record, others, end)
    if claimed is not None and not os.environ.get("LOAD_COPY"):
        name = opened.source.name
        coverage.publish(windowed.pipeline(name, os.environ), name, claimed)
    return {
        "state": "published",
        "incomplete": staged.get("incomplete"),
        "complete_until": claimed.isoformat() if claimed else None,
    }


def loaded(job: dict) -> list[str]:
    """Days every table the refresh keeps by day has."""
    opened = open_source(job["source"])
    found = loaded_days(ready(), table_keys(opened.source).values())
    held = [set(found[key]) for key in opened.refreshed.values()]
    return sorted(set.intersection(*held)) if held else []
