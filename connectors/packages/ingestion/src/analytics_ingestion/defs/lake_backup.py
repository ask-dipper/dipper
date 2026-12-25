"""Opt-in DuckLake backups and independent checks of the recovery point."""

import os
from collections.abc import Mapping
from uuid import UUID

import dagster as dg
from analytics_client_config import ClientConfig
from analytics_client_config.run_tags import DBT_PROJECT, RULES_LANE, WORK_LANE

from analytics_ingestion.backup.__main__ import check
from analytics_ingestion.backup.operations import backup, days
from analytics_ingestion.backup.store import (
    ARCHIVE_URI,
    MAX_AGE_HOURS,
    RETENTION_DAYS,
    SCHEDULE,
)
from analytics_ingestion.client import client_config
from analytics_ingestion.defs.lake_maintenance import LAKE_ENVIRONMENTS


@dg.op
def capture_catalog_and_files(context: dg.OpExecutionContext) -> None:
    completed = backup(os.environ, UUID(context.run_id))
    context.log.info(
        "Completed lake backup %s at snapshot %d",
        completed.generation,
        completed.snapshot,
    )


lake_backup = dg.JobDefinition(
    graph_def=dg.GraphDefinition(
        name="lake_backup", node_defs=[capture_catalog_and_files]
    ),
    # A run that dies mid-backup leaves the writer fenced, so another cannot
    # start: a person releases the hold first (docs/lake-backup.md).
    tags={**WORK_LANE, **DBT_PROJECT, "dagster/max_retries": "0"},
    executor_def=dg.in_process_executor,
)


@dg.op
def check_backup_age(context: dg.OpExecutionContext) -> None:
    context.log.info("Latest completed lake backup %s", check())


lake_backup_freshness = dg.JobDefinition(
    graph_def=dg.GraphDefinition(
        name="lake_backup_freshness", node_defs=[check_backup_age]
    ),
    # It reads only the archive's record of the latest backup, never the lake,
    # so it takes no place of a run that opens the warehouse (ADR 0060).
    # A storage call that hangs would hold that lane against rules checks of
    # drafts, so the run stops after five minutes.
    tags={**RULES_LANE, "dagster/max_runtime": "300"},
    executor_def=dg.in_process_executor,
)


def build_definitions(config: ClientConfig, env: Mapping[str, str]) -> dg.Definitions:
    if (
        config.warehouse != "ducklake"
        or env.get("ANALYTICS_ENVIRONMENT") not in LAKE_ENVIRONMENTS
        or not env.get(ARCHIVE_URI)
    ):
        return dg.Definitions()
    days(env, RETENTION_DAYS)
    days(env, MAX_AGE_HOURS)
    schedules = [
        dg.ScheduleDefinition(
            job=job,
            description=description,
            cron_schedule=cron,
            execution_timezone="UTC",
            default_status=dg.DefaultScheduleStatus.RUNNING,
        )
        for job, cron, description in (
            (lake_backup, env[SCHEDULE], "Back up the DuckLake catalog and files."),
            (
                lake_backup_freshness,
                "15 * * * *",
                "Check that the latest completed DuckLake backup is recent enough.",
            ),
        )
    ]
    return dg.Definitions(
        jobs=[lake_backup, lake_backup_freshness], schedules=schedules
    )


@dg.definitions
def defs() -> dg.Definitions:
    return build_definitions(client_config(), os.environ)
