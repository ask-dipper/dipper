"""Preview or apply a person's confirmation that one source table is really
empty (ADR 0103).

A key listing that lists nothing deletes nothing by itself (``kit.prune``),
so a table its source has really emptied fails every load of its listing. A
person, or a tool such as Dipper, starts ``source_table_empty`` with the
source and that table. A preview counts the rows that would go. An apply
names the preview, reads the listing from the source again and deletes the
counted rows only if it is still empty. The tables stay.
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass, replace
from datetime import UTC, datetime, time
from typing import Literal
from zoneinfo import ZoneInfo

import dagster as dg
from analytics_client_config import (
    load,
    raw_target_name,
)
from analytics_client_config.run_tags import WORK_LANE, startable_tags
from dlt.common.destination.exceptions import DestinationException
from dlt.pipeline.exceptions import PipelineStepFailed
from pydantic import Field

from analytics_ingestion.defs.sources import (
    configured_source,
    first_day,
    source_options,
)
from analytics_ingestion.kit import load_record, windowed
from analytics_ingestion.kit.dagster import hold, run_setting
from analytics_ingestion.kit.load_record import RawTable
from analytics_ingestion.kit.partitioned import EPOCH
from analytics_ingestion.kit.prune import (
    CONFIRM_JOB,
    EMPTIED,
    Listing,
    delete_emptied,
    preview_emptied,
)
from analytics_ingestion.kit.review import (
    reviewed_output,
    reviewed_rows,
    row_metadata,
    successful_run,
)
from analytics_ingestion.kit.runtime import resource_tag, target
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import default_registry

JOB_NAME = CONFIRM_JOB
OP_NAME = "confirm_empty_table"
METADATA = ("source", "table", "mode", "rows")
# What a load this job can confirm reports when it fails, for the contract.
# A source's own failures, such as a missing settings file, are RuntimeErrors
# whose messages name no secret.
FAILURES = (
    ValueError,
    OSError,
    RuntimeError,
    DestinationException,
    PipelineStepFailed,
)
REFUSED_LOAD = {
    "refusal_kind": EMPTIED,
    "failure_metadata": ["refusal_kind", "source", "table"],
}


class EmptyTableConfig(dg.Config):
    source: str = Field(
        description="The source, by its configured name, such as "
        "shopify_discounts or bigquery.<connection>."
    )
    table: str = Field(
        description="The source's one table to confirm as empty, such as "
        "discounts: a table whose load lists its keys."
    )
    mode: Literal["preview", "apply"] = Field(
        description="Count the rows that would go, or apply a confirmed preview."
    )
    preview_run_id: str | None = Field(
        default=None, description="The reviewed preview for apply."
    )


@dataclass(frozen=True)
class _Listed:
    """The table to confirm, its keys' listing, and where that read starts."""

    source: WindowedSource
    keys: Listing
    start: datetime


def _listed(env: Mapping[str, str], ask: EmptyTableConfig) -> _Listed:
    """The declared table ``ask`` names, or why it can't be confirmed."""
    config = load(env)
    name, _, named = ask.source.partition(".")
    connection = named or None
    declaration = default_registry().declarations.get(name)
    options = source_options(config, name, connection) if declaration else None
    if declaration is None or options is None:
        raise ValueError(f"client.yaml turns on no source named {ask.source!r}")
    source = configured_source(config, env, declaration, connection)
    listings = {table.prunes: table for table in source.tables if table.prunes}
    listing = listings.get(ask.table)
    if listing is None:
        raise ValueError(
            f"{ask.source} lists no keys of a table named {ask.table!r}, so there is "
            f"nothing to confirm. Tables that can be: {', '.join(listings) or 'none'}."
        )
    day = first_day(options)
    zone = ZoneInfo(config.reporting_time_zone)
    start = EPOCH if day is None else datetime.combine(day, time(), zone)
    keys = Listing(source.name, source.table(ask.table), listing.name)
    return _Listed(source, keys, start)


def _reviewed(instance: dg.DagsterInstance, ask: EmptyTableConfig) -> dict[str, int]:
    preview = successful_run(instance, ask.preview_run_id, JOB_NAME)
    wanted = {"source": ask.source, "table": ask.table, "mode": "preview"}
    if any(run_setting(preview, OP_NAME, key) != wanted[key] for key in wanted):
        raise ValueError("The preview does not match the requested source and table")
    return reviewed_rows(reviewed_output(instance, preview, OP_NAME))


def _operate(
    context: dg.OpExecutionContext, env: Mapping[str, str], ask: EmptyTableConfig
) -> dict[str, int]:
    found = _listed(env, ask)
    source, snapshot = found.source, found.source.table(found.keys.snapshot)
    reviewed = _reviewed(context.instance, ask) if ask.mode == "apply" else None
    hold(context, resource_tag(source.name), source.name)
    if target(env, raw_target_name(source.name)).existing() is None:
        raise ValueError(f"{source.name} has not loaded, so there is nothing to remove")
    pipeline = windowed.pipeline(source.name, env)
    if pipeline.has_pending_data:
        raise ValueError(f"{source.name} has an unfinished load. Run its load first.")
    began = datetime.now(UTC).replace(microsecond=0)
    if reviewed is None:
        return preview_emptied(pipeline, found.keys, began)
    # Write what the source lists now, without the prune an ordinary load runs.
    alone = replace(source, tables=(replace(snapshot, prunes=None),))
    strict = {**env, windowed.CONFIRM_EMPTY: "1"}
    try:
        _ = windowed.load(alone, strict, (found.start, began), [snapshot.name])
    except FAILURES as error:
        raise ValueError(
            f"{source.name} did not prove that {found.keys.table.name} is empty. "
            f"Nothing was deleted. {error}"
        ) from error
    pipeline = windowed.pipeline(source.name, env)
    # Until the deletion is known to have finished, no day counts as loaded.
    # After it, the days are as loaded as before: the source has no rows.
    emptied = RawTable(source.name, found.keys.table.name)
    record = load_record.open_record(env)
    held = record.take(emptied)
    try:
        counts = delete_emptied(pipeline, found.keys, began, reviewed)
    except ValueError:
        # The reviewed counts changed, and nothing was deleted.
        record.put_back(emptied, held)
        raise
    record.put_back(emptied, held)
    return counts


@dg.op(name=OP_NAME, out=dg.Out(dg.Nothing))
def confirm_empty_table(
    context: dg.OpExecutionContext, config: EmptyTableConfig
) -> dg.Output[None]:
    try:
        counts = _operate(context, os.environ, config)
    except FAILURES as error:
        raise dg.Failure(str(error), allow_retries=False) from None
    return dg.Output(
        None,
        metadata={
            "source": dg.MetadataValue.text(config.source),
            "table": dg.MetadataValue.text(config.table),
            "mode": dg.MetadataValue.text(config.mode),
            "rows": dg.MetadataValue.json(counts),
            **row_metadata(counts),
        },
    )


job = dg.JobDefinition(
    graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[confirm_empty_table]),
    description=(
        "Preview or apply a confirmation that one source table is really empty. "
        "Applying reads the source again and deletes the rows the preview "
        "counted only if it still lists none. Keeps the table."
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
