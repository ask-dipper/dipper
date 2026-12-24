"""Build the Dagster job of every ``SourceJob`` a source declares (ADR 0070).

A tool, such as Dipper, starts one by its name with its settings. The run
reports what the job found as run metadata, which Dagster's API returns, and
loads and changes nothing. The jobs are defined whether or not client.yaml
lists their source, so what a first listing needs can be looked up before it.
"""

import os
from collections.abc import Mapping
from typing import cast

import dagster as dg
from analytics_client_config.run_tags import CHECK_LANE, startable_tags

from analytics_ingestion.kit.source_job import SourceJob
from analytics_ingestion.registry import default_registry


def build_job(declared: SourceJob) -> dg.JobDefinition:
    """The Dagster job that runs ``declared`` beside loads."""

    @dg.op(
        name=declared.step,
        description=declared.description,
        config_schema={
            name: dg.Field(str, description=description)
            for name, description in declared.settings.items()
        },
        out=dg.Out(dg.Nothing),
    )
    def step(context: dg.OpExecutionContext) -> dg.Output[None]:
        settings = cast(Mapping[str, str], context.op_config)
        try:
            found = declared.run(os.environ, settings)
        except ValueError as error:
            raise dg.Failure(str(error)) from None
        for name, value in found.items():
            if not isinstance(value, str):
                context.log.info("Found %d %s", len(value), name)
        return dg.Output(
            None,
            metadata={
                name: dg.MetadataValue.text(value)
                if isinstance(value, str)
                else dg.MetadataValue.json(value)
                for name, value in found.items()
            },
        )

    return dg.JobDefinition(
        graph_def=dg.GraphDefinition(name=declared.name, node_defs=[step]),
        description=declared.description,
        executor_def=dg.in_process_executor,
        tags={
            **startable_tags("lookup"),
            **CHECK_LANE,
            "dagster/max_retries": "0",
            "dagster/max_runtime": str(declared.max_seconds),
        },
    )


@dg.definitions
def defs() -> dg.Definitions:
    return dg.Definitions(
        jobs=[
            build_job(job)
            for source in default_registry().declarations.values()
            for job in source.jobs
        ]
    )
