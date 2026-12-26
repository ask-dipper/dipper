"""BigQuery connector declaration for ingestion."""

from collections.abc import Mapping
from typing import TYPE_CHECKING

from analytics_client_config import ClientConfig
from analytics_client_config.sources import bigquery as bigquery_config

from analytics_ingestion.bigquery.settings import SETTINGS
from analytics_ingestion.kit.reads import Reads, prunes
from analytics_ingestion.kit.sql_keys import key_check
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import SourceDeclaration

if TYPE_CHECKING:
    from analytics_ingestion.kit.sql import Database


def _loader(
    config: ClientConfig, _env: Mapping[str, str], connection: str | None
) -> WindowedSource:
    from analytics_ingestion.bigquery.source import source

    assert connection is not None
    return source(
        connection,
        config.sources.connections_of(bigquery_config.SOURCE)[connection],
        config.reporting_time_zone,
    )


def _database(
    config: ClientConfig, env: Mapping[str, str], connection: str
) -> "Database":
    from analytics_ingestion.bigquery.source import database

    listed = config.sources.connections_of(bigquery_config.SOURCE)
    return database(env, connection, listed[connection])


KEY_CHECK = key_check(
    "bigquery",
    (
        "BigQuery bills the billing project for the bytes it scans, up to the "
        "whole table when window_column does not limit the partitions read."
    ),
    _database,
)

SOURCE = SourceDeclaration(
    name="bigquery",
    connector="bigquery",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=None,
    incremental=True,
    reads=(Reads(prunes, "weekly"),),
    lists_tables=True,
    job_per_table=True,
    jobs=(KEY_CHECK,),
)
