"""Drop the scratch builds of dbt checks nobody needs any more (ADR 0127).

A draft's check is dropped when the draft is published or discarded. This job
catches the rest: a draft left open, a check canceled or cut off by a crash or
a deployment, and a drop that failed. Every six hours it lists the schemas of
``<environment>_check_*``, pairs them with Dagster's runs of ``dbt_check``
(``check_scratch``), and drops what expired. It keeps a build while a check of
it is queued or running, for a day after one finished, and as long as
``dbt_check_keep`` asked. One no run here built is reported, never dropped.

It shares the ``check`` lane, which takes one run at a time, so no check builds
while it drops. Until ``dbt.drop_expired_checks`` is on in ``client.yaml`` it
only reports, as does a run with ``report_only``. A drop that fails fails the
run, after the others are tried, and the next sweep tries it again.
"""

import os
from collections.abc import Mapping
from datetime import UTC, datetime

import dagster as dg
from analytics_client_config import load
from analytics_client_config.run_tags import CHECK_LANE, startable_tags

# Dagster's failure reason tag is internal.
from dagster._core.storage.tags import RUN_FAILURE_REASON_TAG
from pydantic import Field

from analytics_transformations.check_scratch import (
    Checks,
    EndedCheck,
    Scratch,
    judge,
    namespaces,
)
from analytics_transformations.defs import dbt_check, dbt_check_drop, dbt_check_keep
from analytics_transformations.defs.dbt_docs import docs_namespace
from analytics_transformations.drops import (
    ACTIVE,
    CHECK_SIZES,
    LIST_SCHEMAS,
    listed,
    run_setting,
    sizes,
)

JOB_NAME = "dbt_check_sweep"
# What a run reports: whether it drops, and each scratch build it found.
METADATA = ("drops", "builds")
# What it says of each build.
BUILD_FIELDS = (
    "namespace",
    "name",
    "schemas",
    "state",
    "run",
    "status",
    "ended",
    "expires",
    "bytes",
    "problem",
)
# The reason Dagster gives a run that failed in its own step. Any other, such
# as a container that died, left no result to read.
STEP_FAILURE = "STEP_FAILURE"


def _finished(run: dg.DagsterRun) -> bool:
    """Whether the check got to a result. A failure that gives no reason counts
    as one, which keeps its tables longer."""
    if run.status is dg.DagsterRunStatus.SUCCESS:
        return True
    reason = run.tags.get(RUN_FAILURE_REASON_TAG, STEP_FAILURE)
    return run.status is dg.DagsterRunStatus.FAILURE and reason == STEP_FAILURE


def checks(instance: dg.DagsterInstance, env: Mapping[str, str]) -> Checks:
    """Every check Dagster ran, by the scratch namespace it builds in."""
    active: set[str] = set()
    ended: dict[str, list[EndedCheck]] = {}
    records = instance.get_run_records(
        filters=dg.RunsFilter(job_name=dbt_check.JOB_NAME)
    )
    for record in records:
        run = record.dagster_run
        name = run_setting(run, dbt_check.check_dbt_draft.name, "name")
        if not isinstance(name, str) or not dbt_check.NAME.fullmatch(name):
            continue
        namespace = dbt_check.scratch_namespace(env, name)
        if run.status in ACTIVE:
            active.add(namespace)
            continue
        ended.setdefault(namespace, []).append(
            EndedCheck(
                run.run_id,
                name,
                run.status.value,
                dbt_check.ended_at(record),
                _finished(run),
            )
        )
    return Checks(frozenset(active), ended, dbt_check_keep.kept(instance, env))


def _told(build: Scratch, outcome: str, problem: str = "") -> dict[str, object]:
    latest = build.latest
    expires = build.expires
    return {
        "namespace": build.namespace,
        "name": latest.name if latest else None,
        "schemas": list(build.schemas),
        "state": outcome,
        "run": latest.run_id if latest else None,
        "status": latest.status if latest else None,
        "ended": latest.ended.isoformat(timespec="seconds") if latest else None,
        "expires": expires.isoformat(timespec="seconds") if expires else None,
        "bytes": None,
        "problem": problem or None,
    }


def _bytes(build: Scratch, held: Mapping[str, int]) -> int | None:
    """What the build takes, or None where the warehouse keeps no sizes."""
    found = [held[each] for each in build.schemas if each in held]
    return sum(found) if found else None


def _sizes(env: Mapping[str, str], environment: str) -> dict[str, int]:
    """The bytes in each check's schema. Failing to read them stops no drop."""
    try:
        return sizes(dbt_check_drop.run_alone(env, CHECK_SIZES, environment))
    except RuntimeError as error:
        dg.get_dagster_logger().warning("Couldn't measure the checks: %s", error)
        return {}


def _drop(
    instance: dg.DagsterInstance, env: Mapping[str, str], build: Scratch
) -> dict[str, object]:
    """Drop an expired build, unless someone checked or kept it meanwhile."""
    if build.latest is None or build.state != "expired":
        return _told(build, build.state)
    refused = dbt_check_drop.refusal(instance, build.latest.name)
    if refused is not None:
        return _told(build, "active")
    kept = dbt_check_keep.kept(instance, env).get(build.namespace)
    if kept is not None and kept > datetime.now(UTC):
        return _told(build, "kept")
    try:
        _ = dbt_check_drop.drop_namespace(env, build.namespace)
    except RuntimeError as error:
        return _told(build, "failed", str(error))
    return _told(build, "dropped")


def sweep(
    instance: dg.DagsterInstance, env: Mapping[str, str], now: datetime, *, drop: bool
) -> list[dict[str, object]]:
    """What became of each scratch build in the warehouse."""
    environment = docs_namespace(env)
    schemas = listed(dbt_check_drop.run_alone(env, LIST_SCHEMAS, environment))
    found = namespaces(schemas, environment)
    if not found:
        return []
    known = checks(instance, env)
    builds = [judge(each, names, known, now) for each, names in found.items()]
    # Measured first: a dropped build has no size left.
    held = _sizes(env, environment)
    return [
        (_drop(instance, env, build) if drop else _told(build, build.state))
        | {"bytes": _bytes(build, held)}
        for build in builds
    ]


class SweepConfig(dg.Config):
    """Whether this run may drop anything."""

    report_only: bool = Field(
        default=False,
        description="Report each build and drop none, whatever client.yaml says.",
    )


@dg.op(
    description="Drop dbt checks' expired scratch builds, or only report them.",
    out=dg.Out(dg.Nothing),
)
def sweep_dbt_checks(
    context: dg.OpExecutionContext, config: SweepConfig
) -> dg.Output[None]:
    allowed = load(os.environ).dbt.drop_expired_checks
    drop = allowed and not config.report_only
    try:
        builds = sweep(context.instance, os.environ, datetime.now(UTC), drop=drop)
    except RuntimeError as error:
        raise dg.Failure(str(error)) from None
    for build in builds:
        context.log.info("%s: %s", build["namespace"], build["state"])
    metadata = {
        "drops": dg.MetadataValue.bool(allowed),
        "builds": dg.MetadataValue.json(builds),
    }
    failed = [str(build["namespace"]) for build in builds if build["state"] == "failed"]
    if failed:
        raise dg.Failure(f"Couldn't drop {', '.join(failed)}", metadata=metadata)
    return dg.Output(None, metadata=metadata)


job = dg.JobDefinition(
    graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[sweep_dbt_checks]),
    description=(
        "Drop the scratch builds of dbt checks that ended over a day ago, were "
        "canceled or crashed, unless dbt_check_keep holds one. Reports them "
        "without dropping any until dbt.drop_expired_checks is on in "
        "client.yaml. Never drops one that no dbt_check here built."
    ),
    executor_def=dg.in_process_executor,
    tags={**startable_tags("maintenance"), **CHECK_LANE, "dagster/max_retries": "0"},
)

schedule = dg.ScheduleDefinition(
    name=f"{JOB_NAME}_schedule",
    job=job,
    cron_schedule="20 */6 * * *",
    execution_timezone="UTC",
    description="Sweeps dbt checks' scratch builds every six hours.",
    default_status=dg.DefaultScheduleStatus.RUNNING,
)

defs = dg.Definitions(jobs=[job], schedules=[schedule])
