"""Load a table of results another tool worked out (ADR 0122).

A tool that works something out of the warehouse's data, such as a score for
each customer, leaves the table in the folder ``ANALYTICS_FUNCTION_RESULTS``
names and starts ``function_results_load`` with the ``table`` to replace and
the ``result`` it left (``kit.function_results``). It is a load like any other:
a dbt build follows it, and ``raw_look`` reads its dataset. The rows are never
run settings, which Dagster keeps and shows. The job registers only where the
folder is mounted.
"""

import os
from collections.abc import Mapping

import dagster as dg
from analytics_client_config import RESULTS_SOURCE, raw_dataset_name
from analytics_client_config.run_tags import LOADS_RAW, startable_tags
from dlt.pipeline.exceptions import PipelineStepFailed
from pydantic import Field

from analytics_ingestion.kit.dagster import (
    DEFAULT_MAX_RUNTIME,
    dataset_tag,
    job_tags,
)
from analytics_ingestion.kit.function_results import (
    FOLDER_VARIABLE,
    ResultRefused,
    load_result,
)
from analytics_ingestion.kit.raw_assets import table_path
from analytics_ingestion.kit.runtime import resource_tag

JOB_NAME = "function_results_load"
# What a run reports.
METADATA = ("dataset", "table", "rows")


class FunctionResultsConfig(dg.Config):
    """Which result to load, and the table it replaces."""

    table: str = Field(
        description=(
            "The table of raw_functions to replace, such as churn. Lowercase "
            "letters, digits and single underscores."
        )
    )
    result: str = Field(
        description=(
            "The ID of the result's file in the results folder, without .jsonl."
        )
    )


@dg.op(
    description="Replace one table with a result left in the results folder.",
    out=dg.Out(dg.Nothing),
)
def load_function_result(
    context: dg.OpExecutionContext, config: FunctionResultsConfig
) -> dg.Output[None]:
    try:
        loaded = load_result(os.environ, config.table, config.result)
    except (ResultRefused, ValueError) as error:
        raise dg.Failure(str(error), allow_retries=False) from None
    except PipelineStepFailed as error:
        # dlt's own message can quote a row.
        raise dg.Failure(
            f"The warehouse didn't take the result at the {error.step} step."
        ) from None
    metadata = {
        "dataset": dg.MetadataValue.text(loaded.dataset),
        "table": dg.MetadataValue.text(loaded.table),
        "rows": dg.MetadataValue.int(loaded.rows),
    }
    context.log_event(
        dg.AssetMaterialization(
            dg.AssetKey(table_path(RESULTS_SOURCE, loaded.table)), metadata=metadata
        )
    )
    return dg.Output(None, metadata=metadata)


job = dg.JobDefinition(
    graph_def=dg.GraphDefinition(name=JOB_NAME, node_defs=[load_function_result]),
    description=(
        "Replace one table of raw_functions with a result another tool worked "
        "out and left in the results folder. Refuses a result with no rows, "
        "and a column whose type changed. Safe to repeat while the file is "
        "there."
    ),
    executor_def=dg.in_process_executor,
    tags={
        **job_tags(resource_tag(RESULTS_SOURCE), DEFAULT_MAX_RUNTIME),
        **dataset_tag(raw_dataset_name(RESULTS_SOURCE)),
        **startable_tags("load"),
        **LOADS_RAW,
    },
)


def build_definitions(env: Mapping[str, str]) -> dg.Definitions:
    """The job registers only where the results folder is mounted."""
    if not env.get(FOLDER_VARIABLE, "").strip():
        return dg.Definitions()
    return dg.Definitions(jobs=[job])


@dg.definitions
def defs() -> dg.Definitions:
    return build_definitions(os.environ)
