"""Bring a source's raw data up to a new release, right after it starts
(ADR 0074).

A release can declare a raw column a source's tables don't have yet (ADR
0066). ``raw_upgrade`` adds the declared columns one enabled source's existing
raw tables lack, nullable, without loading rows
(``source_data.add_declared_columns``).

The ``raw_upgrade_after_release`` sensor starts it. It records, per enabled
source, a fingerprint of the columns the source declares once a run for that
fingerprint succeeded, so it asks again only when a release changes them or a
source is turned on. A failed run is asked for again, up
to ``ATTEMPTS`` runs per fingerprint. Each run holds its source's exclusive
resource (``kit.dagster.hold``), so it never runs beside that source's load.
The sensor starts it with the tag, so it waits for a running load. A run
whose fingerprint tag no longer matches what the source declares, such as
one queued before client.yaml changed, is refused: its success would be
recorded for work it didn't do. Both register while client.yaml turns on a
source that declares its columns.
"""

import hashlib
import json
import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import dagster as dg
from analytics_client_config.run_tags import (
    EXCLUSIVE_RESOURCE,
    FINGERPRINT_TAG,
    WORK_LANE,
)
from pydantic import Field

from analytics_ingestion.client import ClientConfig, client_config
from analytics_ingestion.declared_columns import declared
from analytics_ingestion.kit.dagster import ACTIVE, hold
from analytics_ingestion.kit.runtime import resource_tag
from analytics_ingestion.registry import Declared
from analytics_ingestion.source_data import add_declared_columns

JOB_NAME = "raw_upgrade"
OP_NAME = "upgrade_raw"
SENSOR_NAME = "raw_upgrade_after_release"
MAX_SECONDS = 3600
ATTEMPTS = 3


class RawUpgradeConfig(dg.Config):
    """Which source's raw data to bring up to this release."""

    source: str = Field(
        description=("The source as client.yaml lists it, such as shopify_orders.")
    )


def columns_fingerprint(tables: Declared) -> str:
    """What decides the columns an upgrade adds for a source."""
    shape = sorted(
        (table, name, hint.get("data_type"), hint.get("precision"), hint.get("scale"))
        for table, hints in tables.items()
        for name, hint in hints.items()
    )
    return hashlib.sha256(json.dumps(shape).encode()).hexdigest()[:16]


def fingerprint(source: str) -> str | None:
    """What decides what an upgrade of ``source`` does, or None for a source
    that declares no columns."""
    columns = declared(source)
    return None if columns is None else columns_fingerprint(columns)


def refusal(config: ClientConfig, source: str, tags: Mapping[str, str]) -> str | None:
    """Why a run with ``tags`` may not upgrade ``source``, or None when it may."""
    if not config.enabled(source):
        return f"client.yaml doesn't turn {source} on"
    current = fingerprint(source)
    if current is None:
        return f"{source} declares no columns; it has nothing to upgrade"
    # A success is recorded under the fingerprint the sensor asked with, so
    # the run must do what that fingerprint stands for.
    asked = tags.get(FINGERPRINT_TAG)
    if asked is not None and asked != f"{source}:{current}":
        return (
            f"What {source} declares changed since this run was asked for; "
            f"{SENSOR_NAME} asks again for what it declares now"
        )
    return None


@dg.op(
    name=OP_NAME,
    description="Add the declared columns a source's raw tables lack.",
    out=dg.Out(dg.Nothing),
)
def upgrade_raw(
    context: dg.OpExecutionContext, config: RawUpgradeConfig
) -> dg.Output[None]:
    source = config.source
    loaded = client_config()
    if (why := refusal(loaded, source, context.run.tags)) is not None:
        raise dg.Failure(why, allow_retries=False)
    hold(context, resource_tag(source), source)
    added = add_declared_columns(os.environ, source)
    for table, names in added.items():
        context.log.info("Added to %s: %s", table, ", ".join(names))
    if not added:
        context.log.info("%s's raw data is already at this release", source)
    return dg.Output(
        None,
        metadata={
            "source": dg.MetadataValue.text(source),
            "added": dg.MetadataValue.json(added),
        },
    )


job = dg.JobDefinition(
    graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[upgrade_raw]),
    description=(
        "Add to one enabled source's existing raw tables the columns this "
        "release declares and they lack, nullable, so dbt can read them "
        "before the source's next load. Creates no table and loads no rows. "
        f"Started by the {SENSOR_NAME} sensor."
    ),
    executor_def=dg.in_process_executor,
    tags={
        **WORK_LANE,
        "dagster/max_retries": "0",
        "dagster/max_runtime": str(MAX_SECONDS),
    },
)


@dataclass(frozen=True)
class Decision:
    """Run requests to issue and source fingerprints to save in the cursor."""

    requests: list[dg.RunRequest]
    cursor: dict[str, str]


def decide(
    fingerprints: Mapping[str, str],
    recorded: Mapping[str, str],
    runs: Mapping[str, Sequence[dg.DagsterRunStatus]],
) -> Decision:
    """The runs to ask for and the fingerprints to record, given each
    upgradable source's fingerprint, those recorded and the statuses of the
    runs for each ``<source>:<fingerprint>``."""
    cursor = {s: f for s, f in recorded.items() if s in fingerprints}
    requests: list[dg.RunRequest] = []
    for source, current in sorted(fingerprints.items()):
        if recorded.get(source) == current:
            continue
        key = f"{source}:{current}"
        statuses = runs.get(key, ())
        if any(status in ACTIVE for status in statuses):
            continue
        if dg.DagsterRunStatus.SUCCESS in statuses:
            cursor[source] = current
        elif len(statuses) < ATTEMPTS:
            requests.append(
                dg.RunRequest(
                    run_key=f"{key}:{len(statuses) + 1}",
                    run_config={"ops": {OP_NAME: {"config": {"source": source}}}},
                    tags={
                        EXCLUSIVE_RESOURCE: resource_tag(source),
                        FINGERPRINT_TAG: key,
                    },
                )
            )
    return Decision(requests, cursor)


def fingerprints(config: ClientConfig) -> dict[str, str]:
    """Each enabled source that has something to upgrade, with its fingerprint."""
    found = {source: fingerprint(source) for source in config.sources.enabled}
    return {source: value for source, value in found.items() if value is not None}


def _tick(context: dg.SensorEvaluationContext) -> dg.SensorResult:
    # CI registers the real jobs but has no writable target (ADR 0029).
    # Launching one container per source would exhaust every retry on startup.
    if os.environ.get("ANALYTICS_ENVIRONMENT") == "ci":
        return dg.SensorResult(
            skip_reason="CI uses fixtures and has no raw data to upgrade."
        )
    config = client_config()
    current = fingerprints(config)
    recorded: dict[str, str] = json.loads(context.cursor) if context.cursor else {}
    runs: dict[str, list[dg.DagsterRunStatus]] = {}
    for source, value in current.items():
        if recorded.get(source) == value:
            continue
        key = f"{source}:{value}"
        found = context.instance.get_runs(
            filters=dg.RunsFilter(job_name=JOB_NAME, tags={FINGERPRINT_TAG: key})
        )
        runs[key] = [run.status for run in found]
    decision = decide(current, recorded, runs)
    return dg.SensorResult(
        run_requests=decision.requests,
        cursor=json.dumps(decision.cursor, sort_keys=True),
    )


after_release = dg.SensorDefinition(
    name=SENSOR_NAME,
    evaluation_fn=_tick,
    job=job,
    minimum_interval_seconds=30,
    default_status=dg.DefaultSensorStatus.RUNNING,
    description=(
        f"Start {JOB_NAME} for each enabled source whose declared raw "
        "columns changed since its last successful run, such as after an "
        "upgrade."
    ),
)


def build_definitions(config: ClientConfig) -> dg.Definitions:
    """The job and sensor register while client.yaml turns on a source that
    declares its columns."""
    if not fingerprints(config):
        return dg.Definitions()
    return dg.Definitions(jobs=[job], sensors=[after_release])


@dg.definitions
def defs() -> dg.Definitions:
    return build_definitions(client_config())
