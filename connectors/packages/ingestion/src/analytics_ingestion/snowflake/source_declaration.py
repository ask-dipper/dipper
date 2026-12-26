"""Snowflake connector declaration for ingestion."""

from collections.abc import Mapping
from typing import TYPE_CHECKING

from analytics_client_config import ClientConfig
from analytics_client_config.sources import snowflake as snowflake_config

from analytics_ingestion.kit.sql_keys import key_check
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import SourceDeclaration
from analytics_ingestion.snowflake.settings import SETTINGS

if TYPE_CHECKING:
    from analytics_ingestion.kit.sql import Database


def _loader(
    config: ClientConfig, _env: Mapping[str, str], connection: str | None
) -> WindowedSource:
    from analytics_ingestion.snowflake.source import source

    assert connection is not None
    return source(
        connection,
        config.sources.connections_of(snowflake_config.SOURCE)[connection],
        config.reporting_time_zone,
    )


def _database(
    config: ClientConfig, env: Mapping[str, str], connection: str
) -> "Database":
    from analytics_ingestion.snowflake.source import database

    listed = config.sources.connections_of(snowflake_config.SOURCE)
    return database(env, connection, listed[connection])


KEY_CHECK = key_check(
    "snowflake",
    "Snowflake bills the connection's warehouse while it runs.",
    _database,
)

SOURCE = SourceDeclaration(
    name="snowflake",
    connector="snowflake",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=None,
    lists_tables=True,
    jobs=(KEY_CHECK,),
)
