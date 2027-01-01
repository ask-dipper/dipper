"""Preview or record that days copied into a source's raw tables are loaded
(ADR 0115).

A person who moves from another pipeline can copy its raw tables into the
source's dataset, but a load knows only the days in the load record, so it
would read all of that history again. A person, or a tool such as Dipper,
starts ``source_history_adopt`` with the source and the days the copy holds in
full. A preview checks the tables. An apply names the preview, checks them
again and records each day as loaded, so the next load goes on from there. It
never changes a row.
"""

import os
from collections.abc import Callable, Generator, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

import dagster as dg
from analytics_client_config import (
    ClientConfig,
    load,
    raw_dataset_name,
    raw_target_name,
)
from analytics_client_config.run_tags import WORK_LANE, startable_tags
from dagster._core.events import DagsterEventBatchMetadata, generate_event_batch_id
from dagster_shared.utils import environ
from dlt.common.destination.exceptions import DestinationException
from pydantic import Field

from analytics_ingestion.declared_columns import declared
from analytics_ingestion.defs.retention import check_retention
from analytics_ingestion.defs.sources import (
    configured_source,
    first_day,
    source_options,
)
from analytics_ingestion.kit import windowed
from analytics_ingestion.kit.adopt import Checked, check
from analytics_ingestion.kit.dagster import hold, run_setting
from analytics_ingestion.kit.history_trim import HistoryTrim, preview_trim
from analytics_ingestion.kit.incremental import day_reads
from analytics_ingestion.kit.load_record import DayRead, RawTable
from analytics_ingestion.kit.raw_assets import table_path
from analytics_ingestion.kit.record_loads import ready_record
from analytics_ingestion.kit.review import reviewed_output, successful_run
from analytics_ingestion.kit.runtime import resource_tag, target
from analytics_ingestion.kit.tables import Table
from analytics_ingestion.registry import default_registry

JOB_NAME = "source_history_adopt"
OP_NAME = "adopt_history"
METADATA = ("source", "tables", "days", "mode", "rows", "absent_tables")
# Reported once a table, as `rows:responses`, for a reader that shows no JSON.
TABLE_METADATA = ("rows", "empty_day_count", "empty_days", "unchecked", "recorded")
# What a person judged in a preview, by the metadata that reports it.
REVIEWED = {
    "absent_tables": "absent tables",
    "rows": "row counts",
    "unchecked": "unchecked columns or days",
    "empty_days": "empty days",
}
SETTINGS = ("source", "tables", "first_day", "last_day", "leave_out", "mode")


class AdoptConfig(dg.Config):
    source: str = Field(
        description="The source, by its configured name, such as fairing or "
        "veracore.<connection>."
    )
    tables: str = Field(
        default="",
        description="The source's tables that load by day whose copied days to "
        "record, separated by commas. Leave it empty for all of them.",
    )
    first_day: str = Field(description="The first day the copy holds, YYYY-MM-DD.")
    last_day: str = Field(
        description="The last day the copy holds in full, YYYY-MM-DD, in the "
        "reporting time zone. It must have ended before the copy's last load."
    )
    leave_out: str = Field(
        default="",
        description="Days between them the copy does not hold in full, each "
        "YYYY-MM-DD, separated by commas. They stay unloaded, so a later load "
        "reads them.",
    )
    mode: Literal["preview", "apply"] = Field(
        description="Check the copied tables, or record a confirmed preview's days."
    )
    preview_run_id: str | None = Field(
        default=None, description="The reviewed preview for apply."
    )


@dataclass(frozen=True)
class _Copied:
    """The tables and days to record, the days' partitions, and what the
    source's retention is checked against."""

    source: str
    tables: Sequence[Table]
    days: Sequence[str]
    daily: dg.DailyPartitionsDefinition
    zone: ZoneInfo
    config: ClientConfig
    history_trim: Callable[[], HistoryTrim] | None


def _listed(value: str) -> list[str]:
    return [part.strip() for part in value.split(",") if part.strip()]


def _spans(days: Sequence[str]) -> list[str]:
    """Sorted ``days`` with each run of days in a row as its ends, so a long
    gap stays short enough to read."""
    spans: list[tuple[str, str]] = []
    for day in days:
        before = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
        if spans and spans[-1][1] == before:
            spans[-1] = (spans[-1][0], day)
        else:
            spans.append((day, day))
    return [first if first == last else f"{first} to {last}" for first, last in spans]


def _day(value: str) -> str:
    if date.fromisoformat(value).isoformat() != value:
        raise ValueError(f"{value} is not a YYYY-MM-DD date")
    return value


def _copied(env: Mapping[str, str], ask: AdoptConfig) -> _Copied:
    config = load(env)
    name, _, named = ask.source.partition(".")
    connection = named or None
    declaration = default_registry().declarations.get(name)
    options = source_options(config, name, connection) if declaration else None
    if declaration is None or options is None:
        raise ValueError(f"client.yaml turns on no source named {ask.source!r}")
    source = configured_source(config, env, declaration, connection)
    by_day = {table.name: table for table in source.tables if table.windowed}
    began = first_day(options)
    asked = _listed(ask.tables)
    if unknown := [table for table in asked if table not in by_day]:
        raise ValueError(
            f"{ask.source} loads no table named {', '.join(unknown)} by day. "
            f"Tables that can be: {', '.join(by_day) or 'none'}."
        )
    if began is None or not by_day:
        raise ValueError(
            f"{ask.source} loads no table by day, so its next load reads it in full"
        )
    zone = ZoneInfo(config.reporting_time_zone)
    first, last = _day(ask.first_day), _day(ask.last_day)
    out = {_day(day) for day in _listed(ask.leave_out)}
    if first > last or last >= datetime.now(zone).date().isoformat():
        raise ValueError("last_day must be a day that has ended, on or after first_day")
    if first < began.isoformat():
        raise ValueError(f"{ask.source} starts on {began}, its history_start")
    if stray := sorted(day for day in out if not first <= day <= last):
        raise ValueError(f"{', '.join(stray)} is outside first_day to last_day")
    daily = dg.DailyPartitionsDefinition(
        start_date=began.isoformat(), timezone=zone.key, end_offset=1
    )
    every = daily.get_partition_keys_in_range(dg.PartitionKeyRange(first, last))
    return _Copied(
        source.name,
        [by_day[table] for table in asked or by_day],
        [day for day in every if day not in out],
        daily,
        zone,
        config,
        declaration.history_trim,
    )


def _check(env: Mapping[str, str], copied: _Copied) -> Checked:
    if target(env, raw_target_name(copied.source)).existing() is None:
        raise ValueError(f"{copied.source} has no raw tables")
    pipeline = windowed.pipeline(copied.source, env)
    if pipeline.has_pending_data:
        raise ValueError(f"{copied.source} has an unfinished load. Run its load first.")
    trim = check_retention(env, copied.source, copied.config)
    found = check(
        (pipeline.destination, raw_dataset_name(copied.source)),
        copied.tables,
        declared(copied.source.partition(".")[0]) or {},
        (copied.days, copied.zone),
    )
    if found.problems:
        raise ValueError(
            "A load can't continue from these tables. " + ". ".join(found.problems)
        )
    if trim is not None and copied.history_trim is not None:
        counts = preview_trim(pipeline, trim, copied.history_trim())
        if early := [table for table, count in counts.items() if count]:
            raise ValueError(
                f"The copy has rows from before {trim.cutoff}, the cutoff of a "
                f"history trim already applied, in {', '.join(early)}. Take them "
                "out of the copy, then preview again."
            )
    return found


def _findings(found: Checked) -> dict[str, dg.MetadataValue]:
    """What the check found, as a run reports it."""
    empty = found.empty_days
    by_table: dict[str, Mapping[str, int | list[str]]] = {
        "rows": found.rows,
        "empty_day_count": {table: len(days) for table, days in empty.items()},
        "empty_days": {table: _spans(days) for table, days in empty.items()},
        "unchecked": found.unchecked,
    }
    return {
        "rows": dg.MetadataValue.json(found.rows),
        "absent_tables": dg.MetadataValue.text(", ".join(found.absent)),
        **{
            f"{label}:{table}": dg.MetadataValue.int(value)
            if isinstance(value, int)
            else dg.MetadataValue.text(", ".join(value))
            for label, values in by_table.items()
            for table, value in values.items()
        },
    }


def _labelled(
    metadata: Mapping[str, dg.MetadataValue], label: str
) -> dict[str, dg.MetadataValue]:
    """The metadata named ``label`` or ``label:<table>``."""
    return {
        name: value
        for name, value in metadata.items()
        if name.partition(":")[0] == label
    }


def _confirmed(instance: dg.DagsterInstance, ask: AdoptConfig, found: Checked) -> None:
    preview = successful_run(instance, ask.preview_run_id, JOB_NAME)
    wanted = {**ask.model_dump(), "mode": "preview"}
    if any(
        (run_setting(preview, OP_NAME, name) or "") != wanted[name] for name in SETTINGS
    ):
        raise ValueError("The preview does not match the requested source and days")
    reported, now = reviewed_output(instance, preview, OP_NAME), _findings(found)
    for label, what in REVIEWED.items():
        if _labelled(reported, label) != _labelled(now, label):
            raise ValueError(f"The preview's {what} changed. Preview again.")


def _record(
    context: dg.OpExecutionContext, copied: _Copied
) -> Generator[dg.DagsterEvent, None, dict[str, int]]:
    """Record each day of each table as loaded, but a day a load or an earlier
    apply already recorded; the days recorded, by table."""
    recorded: dict[str, int] = {}
    record = ready_record(context.instance)
    for table in copied.tables:
        key = dg.AssetKey(table_path(copied.source, table.name))
        known = day_reads(record, key)
        days = [day for day in copied.days if day not in known]
        # Dagster indexes only the last asset in a batch. Never mix tables.
        batch = generate_event_batch_id()
        windows = [copied.daily.time_window_for_partition_key(day) for day in days]
        for index, (day, window) in enumerate(zip(days, windows, strict=True), 1):
            yield dg.DagsterEvent.asset_materialization(
                context.get_step_execution_context(),
                dg.AssetMaterialization(
                    key,
                    partition=day,
                    metadata={
                        "window_start": window.start.astimezone(UTC).isoformat(),
                        "window_end": window.end.astimezone(UTC).isoformat(),
                        "adopted": True,
                    },
                ),
                batch_metadata=DagsterEventBatchMetadata(
                    batch, is_end=index == len(days)
                ),
            )
        # Last, so an apply stopped before here reports the days again.
        _ = record.save_days(
            RawTable(copied.source, table.name),
            [
                DayRead(window.start.date(), window.end, window.end, context.run_id)
                for window in windows
            ],
        )
        recorded[table.name] = len(days)
    return recorded


def _operate(
    context: dg.OpExecutionContext, env: Mapping[str, str], ask: AdoptConfig
) -> Generator[dg.DagsterEvent, None, dict[str, dg.MetadataValue]]:
    try:
        copied = _copied(env, ask)
        hold(context, resource_tag(copied.source), copied.source)
        found = _check(env, copied)
        if ask.mode == "apply":
            _ = ready_record(context.instance)
            _confirmed(context.instance, ask, found)
    except (
        dg.Failure,
        ValueError,
        OSError,
        RuntimeError,
        DestinationException,
    ) as error:
        raise dg.Failure(
            f"Nothing was recorded. {error}", allow_retries=False
        ) from None
    # A failure from here on may have recorded some days.
    recorded: dict[str, int] = {}
    if ask.mode == "apply":
        with environ({"DAGSTER_EVENT_BATCH_SIZE": "250"}):
            recorded = yield from _record(context, copied)
    names = [table.name for table in copied.tables]
    return {
        "source": dg.MetadataValue.text(copied.source),
        "tables": dg.MetadataValue.text(", ".join(names)),
        "days": dg.MetadataValue.int(len(copied.days)),
        "mode": dg.MetadataValue.text(ask.mode),
        **_findings(found),
        **{
            f"recorded:{table}": dg.MetadataValue.int(count)
            for table, count in recorded.items()
        },
    }


@dg.op(name=OP_NAME, out=dg.Out(dg.Nothing))
def adopt_history(
    context: dg.OpExecutionContext, config: AdoptConfig
) -> Iterator[dg.DagsterEvent | dg.Output[None]]:
    try:
        metadata = yield from _operate(context, os.environ, config)
    except (ValueError, OSError, RuntimeError, DestinationException) as error:
        raise dg.Failure(str(error), allow_retries=False) from None
    yield dg.Output(None, metadata=metadata)


job = dg.JobDefinition(
    graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[adopt_history]),
    description=(
        "Preview or record that days a person copied into a source's raw tables "
        "are loaded, so its next load goes on from them. Checks the tables' "
        "columns, keys and nested rows, and changes no row."
    ),
    executor_def=dg.in_process_executor,
    tags={
        **startable_tags("maintenance"),
        **WORK_LANE,
        "dagster/max_runtime": "3600",
        "dagster/max_retries": "0",
    },
)


@dg.definitions
def defs() -> dg.Definitions:
    return dg.Definitions(jobs=[job])
