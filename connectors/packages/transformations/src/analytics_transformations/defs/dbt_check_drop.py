"""Drop the scratch namespace a check of a dbt draft built in (ADR 0061).

``dbt_check`` builds a draft into ``<environment>_check_<name>`` and leaves
it there. A person, or a tool that checks drafts for one, starts
``dbt_check_drop`` with the check's ``name`` to drop every schema of that
namespace: its staging, intermediate, marts, seeds, snapshots and test
failures. The schemas come from the toolkit's naming (``dbt/macros/drops.sql``),
never from the caller. The macro needs nothing of the client's project, so it
runs in a project that holds only itself, and dbt has no models to parse.
It refuses while a ``dbt_check`` that builds into that namespace is queued
or running, whose build it would delete under it: one of that name, or of a
name that differs only in its underscores. Run again, it finds nothing and says so.
"""

import os
import shutil
import tempfile
from collections.abc import Mapping
from pathlib import Path

import dagster as dg
from analytics_client_config.run_tags import CHECK_LANE, startable_tags
from pydantic import Field

from analytics_transformations.dbt_runs import Where, run_operation
from analytics_transformations.defs import dbt_check
from analytics_transformations.drops import DROP_NAMESPACE, dropped

JOB_NAME = "dbt_check_drop"
MACRO = DROP_NAMESPACE
# What a run reports: the namespace, and each schema dropped from it.
METADATA = ("namespace", "dropped")
# The project the macro runs in, with the toolkit's own profile.
PROJECT = """name: analytics_drops
version: "1.0.0"
config-version: 2
profile: analytics
"""


class CheckDropConfig(dg.Config):
    """Which check's scratch namespace to drop."""

    name: str = Field(
        description=(
            "The check's name, as dbt_check was given it: every schema of its "
            "scratch namespace <environment>_check_<name> is dropped."
        )
    )


def drop_namespace(env: Mapping[str, str], namespace: str) -> list[str]:
    """Drop every schema of ``namespace``; the ones there were to drop."""
    return dropped(run_alone(env, MACRO, namespace))


def run_alone(env: Mapping[str, str], macro: str, namespace: str) -> str:
    """Run one of the macros in ``drops.sql`` in a project that holds only them,
    so it works whatever the client's project says; return what it printed."""
    with tempfile.TemporaryDirectory(prefix="dbt-drop-") as folder:
        project = Path(folder) / "project"
        (project / "macros").mkdir(parents=True)
        _ = (project / "dbt_project.yml").write_text(PROJECT)
        macros = Path(env["ANALYTICS_TOOLKIT_DBT"]) / "macros"
        _ = shutil.copy(macros / "drops.sql", project / "macros")
        where = Where(project, namespace, Path(folder) / "target")
        return run_operation(env, macro, {}, where)


def refusal(instance: dg.DagsterInstance, name: str) -> str | None:
    """Why ``name``'s scratch may not be dropped now, or None."""
    run = dbt_check.active_check(instance, name)
    if run is None:
        return None
    return (
        f"A {dbt_check.JOB_NAME} of {name} is queued or running "
        f"(run {run.run_id}); drop its scratch once it ends."
    )


@dg.op(
    description="Drop every schema of a dbt check's scratch namespace.",
    out=dg.Out(dg.Nothing),
)
def drop_dbt_check(
    context: dg.OpExecutionContext, config: CheckDropConfig
) -> dg.Output[None]:
    try:
        namespace = dbt_check.scratch_namespace(os.environ, config.name)
    except ValueError as error:
        raise dg.Failure(str(error)) from None
    refused = refusal(context.instance, config.name)
    if refused is not None:
        raise dg.Failure(refused)
    try:
        schemas = drop_namespace(os.environ, namespace)
    except RuntimeError as error:
        raise dg.Failure(str(error)) from None
    context.log.info("Dropped from %s: %s", namespace, ", ".join(schemas) or "nothing")
    return dg.Output(
        None,
        metadata={
            "namespace": dg.MetadataValue.text(namespace),
            "dropped": dg.MetadataValue.json(schemas),
        },
    )


job = dg.JobDefinition(
    graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[drop_dbt_check]),
    description=(
        "Drop the scratch namespace a dbt_check of this name built in: every "
        "schema of <environment>_check_<name>, and nothing else. Refuses "
        "while a dbt_check that builds there is queued or running. Run again, "
        "it finds nothing to drop and says so."
    ),
    executor_def=dg.in_process_executor,
    tags={**startable_tags("maintenance"), **CHECK_LANE, "dagster/max_retries": "0"},
)

defs = dg.Definitions(jobs=[job])
