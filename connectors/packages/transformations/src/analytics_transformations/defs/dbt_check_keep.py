"""Keep the scratch build of a dbt check past its usual day (ADR 0127).

``dbt_check_sweep`` drops a finished check's tables after 24 hours. A person
still looking into one starts ``dbt_check_keep`` with the check's ``name`` and
``days``. The run is the record: the sweep reads the latest one that succeeded
for that name, and counts from when it ended. ``days: 0`` lets go again. It
opens no warehouse, and neither a newer check of the name nor
``dbt_check_drop`` waits for it.
"""

import os
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta

import dagster as dg
from analytics_client_config.run_tags import RULES_LANE, startable_tags
from pydantic import Field

from analytics_transformations.defs import dbt_check
from analytics_transformations.drops import run_setting

JOB_NAME = "dbt_check_keep"
MAX_DAYS = 14


class CheckKeepConfig(dg.Config):
    """Which check's scratch build to keep, and how long."""

    name: str = Field(description="The check's name, as dbt_check was given it.")
    days: int = Field(
        ge=0,
        le=MAX_DAYS,
        description=(
            f"Days to keep it from now, at most {MAX_DAYS}. Run again to keep "
            "it longer; 0 stops keeping it."
        ),
    )


@dg.op(
    description="Record how long to keep a dbt check's scratch build.",
    out=dg.Out(dg.Nothing),
)
def keep_dbt_check(config: CheckKeepConfig) -> dg.Output[None]:
    try:
        namespace = dbt_check.scratch_namespace(os.environ, config.name)
    except ValueError as error:
        raise dg.Failure(str(error)) from None
    until = datetime.now(UTC) + timedelta(days=config.days)
    return dg.Output(
        None,
        metadata={
            "namespace": dg.MetadataValue.text(namespace),
            "until": dg.MetadataValue.text(until.isoformat(timespec="seconds")),
        },
    )


def kept(instance: dg.DagsterInstance, env: Mapping[str, str]) -> dict[str, datetime]:
    """Until when each scratch namespace is kept, by its latest request."""
    found: dict[str, datetime] = {}
    records = instance.get_run_records(
        filters=dg.RunsFilter(job_name=JOB_NAME, statuses=[dg.DagsterRunStatus.SUCCESS])
    )
    for record in records:
        run = record.dagster_run
        name = run_setting(run, keep_dbt_check.name, "name")
        days = run_setting(run, keep_dbt_check.name, "days")
        if not isinstance(name, str) or not isinstance(days, int):
            continue
        namespace = dbt_check.scratch_namespace(env, name)
        # The newest comes first.
        _ = found.setdefault(
            namespace, dbt_check.ended_at(record) + timedelta(days=days)
        )
    return found


job = dg.JobDefinition(
    graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[keep_dbt_check]),
    description=(
        "Keep the scratch build of a dbt_check of this name for some days, up "
        f"to {MAX_DAYS}, so dbt_check_sweep leaves it. Publishing or "
        "discarding the draft still drops it."
    ),
    executor_def=dg.in_process_executor,
    tags={**startable_tags("maintenance"), **RULES_LANE},
)

defs = dg.Definitions(jobs=[job])
