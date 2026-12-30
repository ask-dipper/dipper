"""Build the client's dbt project after successful raw loads.

``dbt.build_after_loads`` in client.yaml starts the sensor here; without it the
sensor starts stopped and ``dbt_build`` runs only when started by hand. The
sensor watches runs in the ingestion code location (``deploy/dagster``'s
workspace names it), the only place that writes raw data. When one or more
raw loads there have succeeded since its last look, it asks for one build.
Scheduled loads already running together can share a build: the sensor
waits at most five minutes from the first success. Manual work never waits
for that timer. The build waits in the queue for any build still running,
and runs beside a load where the instance has room (ADR 0057). While a build
is still waiting to start, newer loads ask for none: that build reads them too.
The runs of a history load, a backfill whose runs each load a few days, ask for
no build while it runs; it asks for one when it ends, however it ended, if
any of its loads succeeded (ADR 0064).

One dbt build covers enabled staging, client marts and their tests in the
environment's namespace (ADR 0037, ADR 0044). The sensor builds only affected
tables and tests after the first build of the day (ADR 0079, 0086, 0093).
On Snowflake, matching project files and live marks can let a sensor run
finish without starting dbt (ADR 0117). The step lists unloaded toolkit
staging in ``skipped_raw_tables`` and ``skipped_models``; a client model that
needs it still fails. The project comes from the image or a mounted client
repository. A ``ref`` pins the project and client.yaml to one commit.
"""

import os
import tempfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
from analytics_client_config import load
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    DBT_PROJECT,
    DBT_SCOPE,
    HISTORY_REFRESH,
    WORK_LANE,
    startable_tags,
)

# Backfills are internal to Dagster.
from dagster._core.execution.backfill import BulkActionsFilter, BulkActionStatus
from pydantic import Field

from analytics_transformations import dbt_trigger, history_refresh, snowflake_unchanged
from analytics_transformations.client_project import FULL_REFRESH, client_project
from analytics_transformations.dbt_after_loads import (
    after_loads,
    publication,
    read_inputs,
)
from analytics_transformations.dbt_runs import (
    Unloaded,
    Where,
    dbt_build,
    failure_reason,
    log_skipped,
    results,
)
from analytics_transformations.dbt_settings import project_files
from analytics_transformations.dbt_state import (
    Finished,
    for_checks,
    forget,
    keep,
    last_build,
    reuse_parse,
    today,
)
from analytics_transformations.defs.dbt_docs import docs_namespace
from analytics_transformations.manifest_values import mapping

JOB_NAME = dbt_trigger.JOB_NAME
SENSOR_NAME = "dbt_build_after_loads"
# A build that has been asked for and has not started yet.
WAITING = [
    dg.DagsterRunStatus.QUEUED,
    dg.DagsterRunStatus.NOT_STARTED,
    dg.DagsterRunStatus.STARTING,
]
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
# Run monitoring stops a build that runs longer, so a hung build does not hold
# the dbt project's tag, and lake maintenance, forever (ADR 0078).
MAX_RUNTIME = timedelta(hours=4)


class BuildConfig(dg.Config):
    """Which revision of the client project to build."""

    ref: str | None = Field(
        default=None,
        description=(
            "Build the project and client.yaml from this branch, tag or commit "
            "ID in the mounted client repository. Omit to use the default project."
        ),
    )


@dataclass(frozen=True)
class Built:
    """The commit a build read, the toolkit staging it left out, and how many
    views and tables it left in place."""

    commit: str | None
    skipped: Unloaded
    kept_views: int = 0
    kept_tables: int = 0


def build(
    env: Mapping[str, str],
    ref: str | None = None,
    *,
    by_sensor: bool = False,
    publishing: bool = False,
) -> Built:
    """Build in the environment's namespace and return the commit it built.
    An explicit ref pins the project and client.yaml to the same commit and
    re-creates every view. Toolkit staging whose raw tables have not loaded is
    left out. A sensor run or scoped publication may leave unaffected tables
    in place. A manual build builds every table. ``env`` holds
    ``DBT_FULL_REFRESH`` only when ``history_refresh`` authorized it."""
    refresh = env.get(FULL_REFRESH) == "true"
    with (
        client_project(env, ref, config_from_ref=ref is not None) as project,
        tempfile.TemporaryDirectory(prefix="dbt-build-") as target,
    ):
        dbt_env = {
            **project.environment(env),
            **({FULL_REFRESH: "true"} if refresh else {}),
        }
        where = Where(project.path, docs_namespace(env), Path(target))
        try:
            reusable = ref is None and not refresh
            kept = last_build(dbt_env, where, where.namespace) if reusable else None
            # A refresh records fresh evidence without consulting earlier builds.
            static = ref is None and snowflake_unchanged.trusted_profile(dbt_env)
            files = project_files(dbt_env, where) if static else ""
            reused = (
                snowflake_unchanged.reuse(dbt_env, files, kept, today(dbt_env))
                if reusable and by_sensor and files
                else None
            )
            if reused is None:
                skipped, manifest = read_inputs(
                    dbt_env, where, views=ref is None, files=files
                )
                if refresh:
                    history_refresh.check_models(manifest)
                plan = (
                    publication(manifest, kept, skipped)
                    if publishing
                    else after_loads(manifest, kept, skipped, by_sensor=by_sensor)
                )
            else:
                manifest = reused.manifest
                skipped, plan = reused.inventory, reused.plan
                if reused.idle:
                    return Built(
                        project.commit, skipped, len(plan.views), len(plan.tables)
                    )
            retained = (*plan.views, *plan.tables, *plan.other)
            forget(dbt_env, where.namespace)
            try:
                dbt_build(dbt_env, where, skipped, plan.narrowing)
            except RuntimeError as error:
                nodes = results(where.target)
                if reused is not None and nodes:
                    reuse_parse(where, manifest)
                if finished := for_checks(nodes, retained):
                    keep(dbt_env, where, skipped, finished)
                if refresh and history_refresh.refreshed(manifest, nodes):
                    reason = failure_reason(str(error), nodes)
                    raise history_refresh.RefreshedWithErrors(reason) from None
                raise
            if reused is not None:
                reuse_parse(where, reused.manifest)
        except RuntimeError as error:
            reason = failure_reason(str(error), results(where.target))
            raise dg.Failure(reason) from None
        nodes = results(where.target)
        built = {node.node for node in nodes}
        succeeded = {node.node for node in nodes if node.status == "success"}
        keep(dbt_env, where, skipped, Finished(succeeded.union(retained)))
    views = [view for view in plan.views if view not in built]
    tables = [table for table in plan.tables if table not in built]
    return Built(project.commit, skipped, len(views), len(tables))


@dg.op(description="Run dbt build on the client's project.")
def build_dbt_project(context: dg.OpExecutionContext, config: BuildConfig) -> None:
    with history_refresh.environment(context, config.ref) as env:
        by_sensor = AFTER_LOADS in context.run.tags and FULL_REFRESH not in env
        built = build(
            env,
            config.ref,
            by_sensor=by_sensor,
            publishing=context.run.tags.get(DBT_SCOPE) == "changes",
        )
    commit, skipped = built.commit, built.skipped
    log_skipped(context.log, skipped)
    context.log.info(
        "dbt build passed on %s",
        f"commit {commit}" if commit else "the image's project",
    )
    metadata: dict[str, dg.MetadataValue] = {
        "skipped_raw_tables": dg.MetadataValue.json(list(skipped.tables)),
        "skipped_models": dg.MetadataValue.json(list(skipped.models)),
        "kept_views": dg.MetadataValue.int(built.kept_views),
        "kept_tables": dg.MetadataValue.int(built.kept_tables),
    }
    if config.ref is not None and commit is not None:
        metadata["commit"] = dg.MetadataValue.text(commit)
    context.add_output_metadata(metadata)


def _succeeded(instance: dg.DagsterInstance, record: dg.RunRecord) -> dbt_trigger.Run:
    """A successful run at the time it succeeded, which no tag edit moves."""
    if (end := record.end_time) is not None:
        return _run(record, end)
    events = instance.get_records_for_run(
        record.dagster_run.run_id,
        of_type=dg.DagsterEventType.RUN_SUCCESS,
        limit=1,
        ascending=False,
    ).records
    return _run(record, events[0].timestamp if events else None)


def _run(record: dg.RunRecord, success: float | None = None) -> dbt_trigger.Run:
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


def _ended(
    instance: dg.DagsterInstance, backfill_id: str, ended: float
) -> dbt_trigger.EndedBackfill:
    records = instance.get_run_records(
        filters=dg.RunsFilter(
            tags={BACKFILL_TAG: backfill_id}, statuses=[dg.DagsterRunStatus.SUCCESS]
        )
    )
    jobs = sorted({run.job for run in map(_run, records) if dbt_trigger.is_load(run)})
    return dbt_trigger.EndedBackfill(
        backfill_id, datetime.fromtimestamp(ended, UTC), tuple(jobs)
    )


def _activity(instance: dg.DagsterInstance, after: datetime) -> dbt_trigger.Activity:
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
        tuple(map(_run, active)),
        frozenset(
            b.backfill_id
            for b in ended
            if b.status == BulkActionStatus.COMPLETED_SUCCESS
            and b.backfill_end_timestamp is not None
        ),
    )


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
        op = mapping(ops.get(build_dbt_project.name, {}))
        ref = mapping(op.get("config", {})).get("ref")
    except ValueError:
        return False
    return history_refresh.startable(run, ref)


def _tick(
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
    activity = _activity(instance, after)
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
        for run in (_succeeded(instance, record) for record in records)
        if after < run.at <= activity.read
    ]
    key = _history_key(activity, runs) if full_refresh else None
    waiting = instance.get_run_records(
        filters=dg.RunsFilter(
            job_name=JOB_NAME, statuses=WAITING, tags=HISTORY_REFRESH if key else None
        )
    )
    covered = any(_covers(record.dagster_run) for record in waiting)
    decision = dbt_trigger.decide(runs, cursor, covered, activity)
    context.update_cursor(decision.cursor)
    request = decision.request
    if key and isinstance(request, dg.RunRequest):
        return dg.RunRequest(
            run_key=f"{JOB_NAME}:history:{key}",
            tags={**request.tags, **HISTORY_REFRESH},
        )
    return request


def build_definitions(
    build_after_loads: bool, *, full_refresh_after_history: bool = False
) -> dg.Definitions:
    job = dg.JobDefinition(
        graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[build_dbt_project]),
        description=(
            "Build the client's dbt project: the toolkit staging its sources "
            "enable, its own models and their tests. A manual run and the "
            "first run each day run all applicable data tests. Later "
            "automatic builds that day check affected inputs. History loads "
            "can request a full refresh when enabled in client.yaml. "
            "A run waits for a build already running. With a mounted client "
            "repository it reads the latest committed project unless a ref is set."
        ),
        executor_def=dg.in_process_executor,
        tags={
            **startable_tags("build"),
            **WORK_LANE,
            **DBT_PROJECT,
            "dagster/max_runtime": str(int(MAX_RUNTIME.total_seconds())),
        },
    )

    def evaluate(context: dg.SensorEvaluationContext) -> dg.RunRequest | dg.SkipReason:
        return _tick(context, full_refresh_after_history)

    sensor = dg.SensorDefinition(
        name=SENSOR_NAME,
        evaluation_fn=evaluate,
        job=job,
        minimum_interval_seconds=dbt_trigger.TICK_SECONDS,
        description=(
            "Starts dbt_build after loads. Overlapping scheduled loads can "
            "share one build within five minutes of the first success."
        ),
        default_status=(
            dg.DefaultSensorStatus.RUNNING
            if build_after_loads
            else dg.DefaultSensorStatus.STOPPED
        ),
    )
    return dg.Definitions(jobs=[job], sensors=[sensor])


@dg.definitions
def defs() -> dg.Definitions:
    dbt = load(os.environ).dbt
    return build_definitions(
        dbt.build_after_loads, full_refresh_after_history=dbt.full_refresh_after_history
    )
