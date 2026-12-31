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
environment's namespace (ADR 0037, ADR 0044). A build after loads leaves a model
with a refresh rule as it is until the rule makes it due (ADR 0123). The sensor
builds only affected tables and tests after the first build of the day (ADR
0079, 0086, 0093).
On Snowflake, matching project files and live marks can let a sensor run
finish without starting dbt (ADR 0117). The step lists unloaded toolkit
staging in ``skipped_raw_tables`` and ``skipped_models``; a client model that
needs it still fails. The project comes from the image or a mounted client
repository. A ``ref`` pins the project and client.yaml to one commit.
"""

import os
import tempfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType

import dagster as dg
from analytics_client_config import load
from analytics_client_config.model_refresh import ModelRefresh
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    DBT_PROJECT,
    DBT_SCOPE,
    REFRESH_DUE,
    WORK_LANE,
    startable_tags,
)
from pydantic import Field

from analytics_transformations import (
    dbt_state,
    dbt_trigger,
    history_refresh,
    refresh_build,
    snowflake_unchanged,
)
from analytics_transformations.build_evidence import (
    DagsterRun,
    Finished,
    Planned,
    evidence,
    not_started,
    untouched,
)
from analytics_transformations.build_requests import build_waits, tick
from analytics_transformations.client_project import FULL_REFRESH, client_project
from analytics_transformations.dbt_after_loads import (
    AfterLoads,
    Scope,
    after_loads,
    publication,
    read_inputs,
)
from analytics_transformations.dbt_runs import (
    EVERYTHING,
    Unloaded,
    Where,
    dbt_build,
    failure_reason,
    log_skipped,
)
from analytics_transformations.dbt_settings import project_files
from analytics_transformations.dbt_state import (
    for_checks,
    forget,
    keep,
    last_build,
    reuse_parse,
    today,
)
from analytics_transformations.defs.dbt_docs import docs_namespace
from analytics_transformations.first_loads import Read
from analytics_transformations.load_runs import (
    loads_since,
    refreshes,
)
from analytics_transformations.model_ledger import Ledger, read_ledger, write_ledger
from analytics_transformations.refresh_build import Asked, Parsed, Refresh
from analytics_transformations.refresh_gap import LONGEST_BUILD
from analytics_transformations.refresh_report import HELD_RULES, held_rules
from analytics_transformations.refresh_schedules import refresh_schedules

JOB_NAME = dbt_trigger.JOB_NAME
SENSOR_NAME = "dbt_build_after_loads"
# Run monitoring stops a build that runs longer, so a hung build does not hold
# the dbt project's tag, and lake maintenance, forever (ADR 0078).
MAX_RUNTIME = LONGEST_BUILD
OUTSIDE_DAGSTER = DagsterRun()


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
    """The commit a build read, the toolkit staging it left out, how many
    views and tables it left in place, and what it did to each model."""

    commit: str | None
    skipped: Unloaded
    kept_views: int = 0
    kept_tables: int = 0
    evidence: Mapping[str, dg.MetadataValue] = field(
        default_factory=dict[str, dg.MetadataValue]
    )


@dataclass(frozen=True)
class _Request:
    """One build: its settings, where it reads and writes, and who asked."""

    env: Mapping[str, str]
    where: Where
    ref: str | None
    by_sensor: bool
    dagster: DagsterRun

    @property
    def full_refresh(self) -> bool:
        return self.env.get(FULL_REFRESH) == "true"


@dataclass(frozen=True)
class _Plan:
    """What a build decided before dbt wrote, and the unchanged parse it
    reuses, if any."""

    planned: Planned
    reused: snowflake_unchanged.Reuse | None
    # What the models' refresh rules decided, and what each model last read.
    refresh: Refresh

    @property
    def idle(self) -> bool:
        return self.reused is not None and self.reused.idle


def _refresh(request: _Request, read: Read, parsed: Parsed) -> Refresh:
    # Publishing a change is for what it changes, as a build after loads is.
    automatic = request.by_sensor or request.dagster.publishing
    asked = Asked(read.after, automatic, request.dagster.refreshes)
    return refresh_build.decide(request.env, request.where, parsed, asked)


def _plan(request: _Request) -> _Plan:
    env, where, ref = request.env, request.where, request.ref
    reusable = ref is None and not request.full_refresh
    kept = last_build(env, where, where.namespace) if reusable else None
    # A refresh records fresh evidence without consulting earlier builds.
    static = ref is None and snowflake_unchanged.trusted_profile(env)
    files = project_files(env, where) if static else ""
    ruled = refresh_build.has_rules(env, where.namespace)
    # A load that ends while the marks are read may be among them or not.
    start = datetime.now(UTC)
    if reusable and request.by_sensor and files and not ruled:
        reused = snowflake_unchanged.reuse(env, files, kept, today(env))
        if reused is not None:
            read = Read(start, datetime.now(UTC))
            manifest, inventory = reused.manifest, reused.inventory
            refresh = _refresh(request, read, Parsed(manifest, inventory))
            planned = Planned(read, manifest, inventory, reused.plan, refresh.gate)
            return _Plan(planned, reused, refresh)
    views = ref is None or ruled
    skipped, manifest = read_inputs(env, where, views=views, files=files)
    read = Read(start, datetime.now(UTC))
    if request.full_refresh:
        history_refresh.check_models(manifest)
    refresh = _refresh(request, read, Parsed(manifest, skipped))
    skipped = replace(skipped, holds=refresh.gate.holds(manifest))
    if request.dagster.publishing:
        plan = publication(manifest, kept, skipped)
    elif reusable:
        plan = after_loads(manifest, kept, skipped, by_sensor=request.by_sensor)
    else:
        scope: Scope = "history_refresh" if ref is None else "commit"
        plan = AfterLoads(EVERYTHING, scope=scope)
    plan = replace(plan, held=refresh.gate.held)
    planned = Planned(read, manifest, skipped, plan, refresh.gate)
    return _Plan(planned, None, refresh)


Reported = Mapping[str, dg.MetadataValue]


def _told[T](work: Callable[[], T], otherwise: T) -> T:
    """A report never decides how a build ends: without one, what the build
    did to each model is unknown."""
    try:
        return work()
    except Exception:  # noqa: BLE001  # any problem here is worth only a warning
        dg.get_dagster_logger().warning(
            "Could not record what this build did to each model.", exc_info=True
        )
        return otherwise


def _begin(request: _Request, planned: Planned) -> Ledger:
    """Read the ledger, and take out what this build may change: if it is
    killed, those models' last builds are unknown."""
    env, namespace = request.env, request.where.namespace
    ledger = read_ledger(env, namespace)
    _told(lambda: write_ledger(env, namespace, untouched(planned, ledger)), None)
    return ledger


def _report(
    request: _Request, planned: Planned, finished: Finished, ledger: Ledger
) -> Reported:
    """Say what dbt did, and note each model it built in the ledger."""

    def report() -> Reported:
        found = evidence(planned, finished, ledger, request.dagster)
        write_ledger(request.env, request.where.namespace, found.ledger)
        return found.metadata()

    return _told(report, {})


def _failed(
    request: _Request, plan: _Plan, ledger: Ledger, error: RuntimeError
) -> dg.Failure:
    """Keep what a failed build finished, and say what it did to each model."""
    env, where, planned = request.env, request.where, plan.planned
    finished = Finished.read(where.target, passed=False)
    nodes = finished.nodes
    if plan.reused is not None and nodes:
        reuse_parse(where, planned.manifest)
    if checked := for_checks(nodes, planned.plan.retained):
        keep(env, where, planned.inventory, checked)
    finished = plan.refresh.finish(env, where, finished)
    reason = failure_reason(str(error), nodes)
    metadata = _report(request, planned, finished, ledger)
    if request.full_refresh and history_refresh.refreshed(planned.manifest, nodes):
        return history_refresh.RefreshedWithErrors(reason, metadata=metadata)
    return dg.Failure(reason, metadata=metadata)


def _rebuilt(
    request: _Request, plan: _Plan, first: Finished, ledger: Ledger
) -> Finished:
    """Rebuild whole each model that rows waited too long to reach, build what
    reads it, and note what each model read."""
    env, where, planned = request.env, request.where, plan.planned
    done = [first]
    known = plan.refresh.finish(env, where, first)
    if not plan.refresh.gate.rebuild:
        return first

    def did(step: Finished) -> None:
        nonlocal known
        done.append(done[-1].then(step))
        known = plan.refresh.finish(env, where, done[-1])

    try:
        plan.refresh.rebuild(env, where, planned.inventory, did)
    except RuntimeError as error:
        reason = failure_reason(str(error), done[-1].nodes)
        report = _report(request, planned, known, ledger)
        raise dg.Failure(reason, metadata=report) from None
    return done[-1]


def _all_asked_for(request: _Request, plan: _Plan, report: Reported) -> None:
    """A build a person starts is for every model, so it fails when it had to
    leave one as it was, and a published change when that was one it touches.
    After loads, the report and a warning say so."""
    if problems := plan.refresh.gate.problems:
        dg.get_dagster_logger().warning("Refresh rules: %s", " ".join(problems))
    stopped = plan.refresh.stopped(publishing=request.dagster.publishing)
    if not stopped or request.by_sensor:
        return
    failure = (
        history_refresh.RefreshedWithErrors if request.full_refresh else dg.Failure
    )
    raise failure(f"Built all but: {' '.join(stopped)}", metadata=report)


def _run(request: _Request, plan: _Plan) -> tuple[Reported, set[str]]:
    """Build what ``plan`` selects, and return what it did and the nodes."""
    env, where, planned = request.env, request.where, plan.planned
    plan.refresh.begin(env, where)
    ledger = _begin(request, planned)
    if plan.idle:
        return _report(request, planned, Finished(), ledger), set()
    forget(env, where.namespace)
    try:
        dbt_build(env, where, planned.inventory, planned.plan.narrowing)
    except RuntimeError as error:
        raise _failed(request, plan, ledger, error) from None
    if plan.reused is not None:
        reuse_parse(where, planned.manifest)
    finished = Finished.read(where.target, passed=True)
    finished = _rebuilt(request, plan, finished, ledger)
    succeeded = {node.node for node in finished.nodes if node.status == "success"}
    done = dbt_state.Finished(succeeded.union(planned.plan.retained))
    keep(env, where, planned.inventory, done)
    built = {node.node for node in finished.nodes}
    report = _report(request, planned, finished, ledger)
    _all_asked_for(request, plan, report)
    return report, built


def build(
    env: Mapping[str, str],
    ref: str | None = None,
    *,
    by_sensor: bool = False,
    dagster: DagsterRun = OUTSIDE_DAGSTER,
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
        request = _Request(dbt_env, where, ref, by_sensor, dagster)
        try:
            plan = _plan(request)
        except RuntimeError as error:
            raise dg.Failure(str(error), metadata=not_started()) from None
        except dg.Failure as refusal:
            raise dg.Failure(refusal.description, metadata=not_started()) from None
        report, built = _run(request, plan)
    left, skipped = plan.planned.plan, plan.planned.inventory
    return Built(
        project.commit,
        skipped,
        len(set(left.views) - built),
        len(set(left.tables) - built),
        report,
    )


@dg.op(description="Run dbt build on the client's project.")
def build_dbt_project(context: dg.OpExecutionContext, config: BuildConfig) -> None:
    instance = context.instance
    publishing = context.run.tags.get(DBT_SCOPE) == "changes"
    dagster = DagsterRun(
        context.run_id, loads_since(instance), refreshes(instance), publishing
    )
    with history_refresh.environment(context, config.ref) as env:
        asked = {AFTER_LOADS, REFRESH_DUE} & context.run.tags.keys()
        by_sensor = bool(asked) and FULL_REFRESH not in env
        built = build(env, config.ref, by_sensor=by_sensor, dagster=dagster)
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
        **built.evidence,
    }
    if config.ref is not None and commit is not None:
        metadata["commit"] = dg.MetadataValue.text(commit)
    context.add_output_metadata(metadata)


def build_definitions(
    build_after_loads: bool,
    *,
    full_refresh_after_history: bool = False,
    rules: Mapping[str, ModelRefresh] = MappingProxyType({}),
    zone: str = "UTC",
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
        metadata={HELD_RULES: dg.MetadataValue.json(held_rules(rules))},
    )

    def evaluate(context: dg.SensorEvaluationContext) -> dg.RunRequest | dg.SkipReason:
        return tick(context, full_refresh_after_history)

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
    schedules = refresh_schedules(rules, job, zone, build_waits)
    return dg.Definitions(jobs=[job], sensors=[sensor], schedules=schedules)


@dg.definitions
def defs() -> dg.Definitions:
    client = load(os.environ)
    return build_definitions(
        client.dbt.build_after_loads,
        full_refresh_after_history=client.dbt.full_refresh_after_history,
        rules=client.dbt.model_refresh,
        zone=client.reporting_time_zone,
    )
