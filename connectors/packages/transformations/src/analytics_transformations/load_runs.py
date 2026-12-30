"""Read raw loads from the Dagster instance: the sensor that asks for a build
and the build that says which loads it read (ADR 0122) see the same runs."""

from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta

import dagster as dg

# Backfills are internal to Dagster.
from dagster._core.execution.backfill import BulkActionsFilter, BulkActionStatus

from analytics_transformations import dbt_trigger

# The run tag Dagster gives each run of a backfill, which is how a history
# load runs.
BACKFILL_TAG = "dagster/backfill"
# A history load that may still start or finish runs.
RUNNING_HISTORY = [
    BulkActionStatus.REQUESTED,
    BulkActionStatus.CANCELING,
    BulkActionStatus.FAILING,
]
# A history load that has ended, however it went.
ENDED_HISTORY = [
    BulkActionStatus.COMPLETED,
    BulkActionStatus.COMPLETED_SUCCESS,
    BulkActionStatus.COMPLETED_FAILED,
    BulkActionStatus.FAILED,
    BulkActionStatus.CANCELED,
]
# Dagster finds backfills by when they were created, not when they ended, so
# the sensor looks this far back. A history load runs for hours or days; one
# that runs longer asks for no build when it ends (ADR 0064).
ENDED_LOOKBACK = timedelta(days=30)
# The loads that succeeded after the first instant and by the second.
LoadsBetween = Callable[[datetime, datetime], Sequence[dbt_trigger.Run]]


def as_run(record: dg.RunRecord, success: float | None = None) -> dbt_trigger.Run:
    run = record.dagster_run
    origin = run.remote_job_origin
    return dbt_trigger.Run(
        run_id=run.run_id,
        job=run.job_name,
        location=origin.location_name if origin is not None else None,
        at=(
            record.update_timestamp
            if success is None
            else datetime.fromtimestamp(success, UTC)
        ),
        tags=run.tags,
        backfill=run.tags.get(BACKFILL_TAG),
        start_time=record.start_time,
        end_time=record.end_time,
        timed=success is not None,
    )


def succeeded(instance: dg.DagsterInstance, record: dg.RunRecord) -> dbt_trigger.Run:
    """A successful run at the time it succeeded, which no tag edit moves."""
    if (end := record.end_time) is not None:
        return as_run(record, end)
    events = instance.get_records_for_run(
        record.dagster_run.run_id,
        of_type=dg.DagsterEventType.RUN_SUCCESS,
        limit=1,
        ascending=False,
    ).records
    return as_run(record, events[0].timestamp if events else None)


def no_loads(_after: datetime, _by: datetime) -> Sequence[dbt_trigger.Run]:
    """For a build that runs outside Dagster."""
    return ()


def loads_between(instance: dg.DagsterInstance) -> LoadsBetween:
    def read(after: datetime, by: datetime) -> Sequence[dbt_trigger.Run]:
        # A run is updated last when it ends or later, so none is missed.
        records = instance.get_run_records(
            filters=dg.RunsFilter(
                statuses=[dg.DagsterRunStatus.SUCCESS], updated_after=after
            )
        )
        runs = (succeeded(instance, record) for record in records)
        found = [
            run
            for run in runs
            # A run whose success has no time may be an old one, edited since.
            if dbt_trigger.is_load(run) and run.timed and after < run.at <= by
        ]
        return sorted(found, key=lambda run: run.at)

    return read


def _ended(
    instance: dg.DagsterInstance, backfill_id: str, ended: float
) -> dbt_trigger.EndedBackfill:
    records = instance.get_run_records(
        filters=dg.RunsFilter(
            tags={BACKFILL_TAG: backfill_id}, statuses=[dg.DagsterRunStatus.SUCCESS]
        )
    )
    jobs = sorted({run.job for run in map(as_run, records) if dbt_trigger.is_load(run)})
    return dbt_trigger.EndedBackfill(
        backfill_id, datetime.fromtimestamp(ended, UTC), tuple(jobs)
    )


def load_activity(
    instance: dg.DagsterInstance, after: datetime
) -> dbt_trigger.Activity:
    """Read active runs first so a load finishing between reads is not missed."""
    read = datetime.now(UTC)
    running = instance.get_backfills(
        filters=BulkActionsFilter(statuses=RUNNING_HISTORY)
    )
    ended = instance.get_backfills(
        filters=BulkActionsFilter(
            statuses=ENDED_HISTORY, created_after=read - ENDED_LOOKBACK
        )
    )
    active = instance.get_run_records(
        filters=dg.RunsFilter(statuses=[dg.DagsterRunStatus.STARTED])
    )
    return dbt_trigger.Activity(
        frozenset(backfill.backfill_id for backfill in running),
        tuple(
            _ended(instance, backfill.backfill_id, end)
            for backfill in ended
            if (end := backfill.backfill_end_timestamp) is not None
            and datetime.fromtimestamp(end, UTC) > after
        ),
        read,
        tuple(map(as_run, active)),
        frozenset(
            b.backfill_id
            for b in ended
            if b.status == BulkActionStatus.COMPLETED_SUCCESS
            and b.backfill_end_timestamp is not None
        ),
    )
