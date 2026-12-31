"""When the sensor and the schedules ask for a ``dbt_build``: what one look at
the Dagster instance finds, and whether a build still to start answers it."""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime

import dagster as dg
from analytics_client_config.run_tags import DBT_SCOPE, HISTORY_REFRESH

from analytics_transformations import dbt_trigger, history_refresh
from analytics_transformations.load_runs import load_activity, succeeded
from analytics_transformations.manifest_values import mapping

JOB_NAME = dbt_trigger.JOB_NAME
OP_NAME = "build_dbt_project"
# A build that has been asked for and has not started yet.
WAITING = [
    dg.DagsterRunStatus.QUEUED,
    dg.DagsterRunStatus.NOT_STARTED,
    dg.DagsterRunStatus.STARTING,
]


def _history_key(
    activity: dbt_trigger.Activity, runs: Sequence[dbt_trigger.Run]
) -> str | None:
    ends = (
        (b.ended, b.backfill_id)
        for b in activity.ended_history
        if b.jobs and b.backfill_id in activity.completed_history
    )
    late = (
        (run.at, run.run_id)
        for run in runs
        # Without the time of its success, a load may be one already built.
        if run.timed
        and run.backfill in activity.completed_history
        and dbt_trigger.is_load(run)
    )
    return history_refresh.request_key(ends, late)


def _covers(run: dg.DagsterRun) -> bool:
    """A waiting build that asks for a refresh it will be refused fails before
    it reads anything, so newer loads can't count on it."""
    # A scoped publication can stop without writing if its baseline is gone.
    if run.tags.get(DBT_SCOPE) == "changes":
        return False
    if not HISTORY_REFRESH.items() <= run.tags.items():
        return True
    try:
        ops = mapping(run.run_config.get("ops", {}))
        op = mapping(ops.get(OP_NAME, {}))
        ref = mapping(op.get("config", {})).get("ref")
    except ValueError:
        return False
    return history_refresh.startable(run, ref)


def build_waits(
    instance: dg.DagsterInstance, tags: Mapping[str, str] | None = None
) -> bool:
    """Whether a build that will read everything loaded by now is still to start."""
    waiting = instance.get_run_records(
        filters=dg.RunsFilter(job_name=JOB_NAME, statuses=WAITING, tags=tags)
    )
    return any(_covers(record.dagster_run) for record in waiting)


def tick(
    context: dg.SensorEvaluationContext, full_refresh: bool
) -> dg.RunRequest | dg.SkipReason:
    """With no cursor yet, the sensor starts from now: loads from before it
    ran ask for no build."""
    instance = context.instance
    cursor = context.cursor
    if not cursor:
        context.update_cursor(datetime.now(UTC).isoformat())
        return dg.SkipReason("Watching loads from now on")
    after = datetime.fromisoformat(cursor)
    # Backfills first: each end they see is then no later than the runs read
    # below, so a load updated before that end is among those runs.
    activity = load_activity(instance, after)
    records = instance.get_run_records(
        filters=dg.RunsFilter(
            statuses=[dg.DagsterRunStatus.SUCCESS], updated_after=after
        )
    )
    # Don't spend a run key on a load the cursor will see again, or let a tag
    # edit bring back one it has passed.
    activity = activity.at_read()
    runs = [
        run
        for run in (succeeded(instance, record) for record in records)
        if after < run.at <= activity.read
    ]
    key = _history_key(activity, runs) if full_refresh else None
    covered = build_waits(instance, HISTORY_REFRESH if key else None)
    decision = dbt_trigger.decide(runs, cursor, covered, activity)
    context.update_cursor(decision.cursor)
    request = decision.request
    if key and isinstance(request, dg.RunRequest):
        return dg.RunRequest(
            run_key=f"{JOB_NAME}:history:{key}",
            tags={**request.tags, **HISTORY_REFRESH},
        )
    return request
