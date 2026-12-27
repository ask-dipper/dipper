"""Runs and history loads as Dagster stores them, for the sensor to read."""

from datetime import UTC, datetime, timedelta

import dagster as dg
from analytics_client_config.run_tags import LOADS_RAW

# Backfills, events and the remote origin types are internal; the sensor
# reads backfills and origins, and a run succeeds by an event.
from dagster._core.events import DagsterEvent, DagsterEventType
from dagster._core.execution.backfill import BulkActionStatus, PartitionBackfill
from dagster._core.remote_origin import (
    GrpcServerCodeLocationOrigin,
    RemoteJobOrigin,
    RemoteRepositoryOrigin,
)

INGESTION = GrpcServerCodeLocationOrigin(
    host="ingestion", port=4000, location_name="ingestion"
)


def _load(
    run_id: str, backfill: str | None, job: str, status: dg.DagsterRunStatus
) -> dg.DagsterRun:
    tags = {} if job == "__ASSET_JOB" else dict(LOADS_RAW)
    if backfill is not None:
        tags["dagster/backfill"] = backfill
    return dg.DagsterRun(
        job_name=job,
        run_id=run_id,
        remote_job_origin=RemoteJobOrigin(
            RemoteRepositoryOrigin(INGESTION, "__repository__"), job
        ),
        status=status,
        tags=tags,
    )


def add_load(
    instance: dg.DagsterInstance,
    run_id: str,
    backfill: str | None,
    job: str = "orders_load",
) -> None:
    """A load that succeeds now."""
    _ = instance.add_run(_load(run_id, backfill, job, dg.DagsterRunStatus.STARTED))
    success = DagsterEvent(DagsterEventType.RUN_SUCCESS.value, job)
    instance.report_dagster_event(success, run_id)


def add_untimed_load(instance: dg.DagsterInstance, run_id: str, backfill: str) -> None:
    """A successful load with the status alone: no end and no success event."""
    status = dg.DagsterRunStatus.SUCCESS
    _ = instance.add_run(_load(run_id, backfill, "orders_load", status))


def ended_backfill(
    created: float,
    ended: float | None = None,
    done: bool | None = None,
    *,
    status: BulkActionStatus = BulkActionStatus.COMPLETED_SUCCESS,
) -> PartitionBackfill:
    """History load ``hist``, running until it ends, or ``done`` says so."""
    finished = ended is not None if done is None else done
    return PartitionBackfill(
        backfill_id="hist",
        status=(status if finished else BulkActionStatus.REQUESTED),
        from_failure=False,
        tags={},
        backfill_timestamp=created,
        backfill_end_timestamp=ended,
    )


def cursor_before() -> str:
    return (datetime.now(UTC) - timedelta(minutes=1)).isoformat()
