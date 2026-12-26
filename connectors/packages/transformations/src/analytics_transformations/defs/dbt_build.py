"""Build the client's dbt project after loads change raw data.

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
any of its loads succeeded (ADR 0064). Each build is ``dbt build`` on the
client's project, through ``analytics-dbt``, so
it builds the enabled staging, the client's own marts and their tests
in one run (ADR 0037, ADR 0044). A build without a ``ref`` leaves
in place each DuckDB view that needs no re-creating since the namespace's last
successful build (``dbt_state``, ADR 0079). A build the sensor starts also
leaves in place each table that reads no raw dataset with a load since that
build and runs affected data tests. The first build of a day builds all
applicable tables and runs all applicable data tests (ADR 0086, ADR 0093).
Toolkit staging whose raw tables have not loaded yet, such as a source turned on
before its first load, is left out with a warning, and the step's
``skipped_raw_tables`` and ``skipped_models`` metadata list it; a client's
own model built on it still fails the build. A failed build names every
failed node first in its reason.
The project is the image's copy, or
the client repository's latest commit when one is mounted. A run with a
``ref`` reads the project and client.yaml from that commit (``client_project``).
The models build in the environment's namespace, as the
docs site documents them. ``dbt_build`` is safe to start by hand, so it carries
the startable tag that Dagster's API reports to tools such as Dipper.
"""

import os
import tempfile
from collections.abc import Mapping
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
from analytics_client_config import load
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    DBT_PROJECT,
    WORK_LANE,
    startable_tags,
)

# Backfills are internal to Dagster.
from dagster._core.execution.backfill import BulkActionsFilter, BulkActionStatus
from pydantic import Field

from analytics_transformations import dbt_trigger
from analytics_transformations.client_project import client_project
from analytics_transformations.dbt_after_loads import (
    AfterLoads,
    unchanged,
    unchanged_views,
)
from analytics_transformations.dbt_runs import (
    EVERYTHING,
    Unloaded,
    Where,
    dbt_build,
    failure_reason,
    log_skipped,
    parse_build,
    reject_skipped_dependents,
    results,
    unloaded,
)
from analytics_transformations.dbt_state import (
    Finished,
    forget,
    keep,
    last_build,
    narrowable,
    same_macros,
    today,
)
from analytics_transformations.defs.dbt_docs import docs_namespace
from analytics_transformations.manifest_values import read_json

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


@dataclass(frozen=True)
class Read:
    """What a build read before it chose what to build: where it runs, the
    toolkit staging to leave out, and the project's manifest."""

    where: Where
    skipped: Unloaded
    manifest: object


def _after_loads(env: Mapping[str, str], read: Read, by_sensor: bool) -> AfterLoads:
    """Leave in place the views that need no re-creating since the namespace's
    last successful build; with none kept, build everything (ADR 0079). A
    build the sensor starts leaves tables with no new load too, unless the
    kept build is of an earlier day (ADR 0086)."""
    where, manifest = read.where, read.manifest
    kept = last_build(env, where, where.namespace)
    if (
        kept is None
        or kept.failed_tests
        or not narrowable(manifest)
        or not same_macros(manifest, kept)
    ):
        return AfterLoads(EVERYTHING)
    if by_sensor and kept.day == read.skipped.day:
        return unchanged(manifest, kept, read.skipped)
    return unchanged_views(manifest, kept, read.skipped)


def _keep_for_checks(env: Mapping[str, str], read: Read, plan: AfterLoads) -> None:
    """Keep a build that wrote every relation and failed only data tests, so a
    check of a draft that reads none of what they tested can pass (ADR 0111)."""
    nodes = results(read.where.target)
    failed = [node.node for node in nodes if node.status in ("error", "fail")]
    if not failed or not all(node.startswith("test.") for node in failed):
        return
    done = {node.node for node in nodes if node.status == "success"}
    done |= {*plan.views, *plan.tables}
    keep(env, read.where, read.skipped, Finished(done, failed))


def build(
    env: Mapping[str, str], ref: str | None = None, *, by_sensor: bool = False
) -> Built:
    """Build in the environment's namespace and return the commit it built.
    An explicit ref pins the project and client.yaml to the same commit and
    re-creates every view. Toolkit staging whose raw tables have not loaded is
    left out. Only a build the sensor started, ``by_sensor``, leaves a table
    in place: one a person starts builds every table."""
    with (
        client_project(env, ref, config_from_ref=ref is not None) as project,
        tempfile.TemporaryDirectory(prefix="dbt-build-") as target,
    ):
        dbt_env = project.environment(env)
        where = Where(project.path, docs_namespace(env), Path(target))
        plan = AfterLoads(EVERYTHING)
        try:
            parse_build(dbt_env, where)
            # The day is read once, before the build: see ``dbt_state.keep``.
            skipped = unloaded(dbt_env, where, views=ref is None)
            skipped = replace(skipped, day=today(dbt_env))
            manifest = read_json(where.target / "manifest.json")
            reject_skipped_dependents(manifest, skipped)
            if ref is None:
                read = Read(where, skipped, manifest)
                plan = _after_loads(dbt_env, read, by_sensor)
            forget(dbt_env, where.namespace)
            try:
                dbt_build(dbt_env, where, skipped, plan.narrowing)
            except RuntimeError:
                _keep_for_checks(dbt_env, Read(where, skipped, manifest), plan)
                raise
        except RuntimeError as error:
            reason = failure_reason(str(error), results(where.target))
            raise dg.Failure(reason) from None
        nodes = results(where.target)
        built = {node.node for node in nodes}
        succeeded = {node.node for node in nodes if node.status == "success"}
        done = {*succeeded, *plan.views, *plan.tables}
        keep(dbt_env, where, skipped, Finished(done))
    views = [view for view in plan.views if view not in built]
    tables = [table for table in plan.tables if table not in built]
    return Built(project.commit, skipped, len(views), len(tables))


@dg.op(description="Run dbt build on the client's project.")
def build_dbt_project(context: dg.OpExecutionContext, config: BuildConfig) -> None:
    by_sensor = AFTER_LOADS in context.run.tags
    built = build(os.environ, config.ref, by_sensor=by_sensor)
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


def _run(record: dg.RunRecord) -> dbt_trigger.Run:
    run = record.dagster_run
    origin = run.remote_job_origin
    return dbt_trigger.Run(
        run_id=run.run_id,
        job=run.job_name,
        location=origin.location_name if origin is not None else None,
        updated=record.update_timestamp,
        tags=run.tags,
        backfill=run.tags.get(BACKFILL_TAG),
        start_time=record.start_time,
        end_time=record.end_time,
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
    )


def _tick(context: dg.SensorEvaluationContext) -> dg.RunRequest | dg.SkipReason:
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
    waiting = instance.get_run_records(
        filters=dg.RunsFilter(job_name=JOB_NAME, statuses=WAITING), limit=1
    )
    decision = dbt_trigger.decide(map(_run, records), cursor, bool(waiting), activity)
    context.update_cursor(decision.cursor)
    return decision.request


def build_definitions(build_after_loads: bool) -> dg.Definitions:
    job = dg.JobDefinition(
        graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[build_dbt_project]),
        description=(
            "Build the client's dbt project: the toolkit staging its sources "
            "enable, its own models and their tests. A manual run and the "
            "first run each day run all applicable data tests. Later "
            "automatic builds that day check affected inputs. "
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
    sensor = dg.SensorDefinition(
        name=SENSOR_NAME,
        evaluation_fn=_tick,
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
    return build_definitions(load(os.environ).dbt.build_after_loads)
