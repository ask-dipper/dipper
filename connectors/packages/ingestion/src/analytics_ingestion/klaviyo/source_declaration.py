"""Klaviyo connector declaration for ingestion."""

from collections.abc import Mapping
from datetime import timedelta

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.reads import Reads, prunes
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.klaviyo.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration, named_columns


def _declared() -> Declared:
    from analytics_ingestion.klaviyo import source as klaviyo

    return {table.name: named_columns(table.columns) for table in klaviyo.TABLES}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.klaviyo.source import KLAVIYO

    return KLAVIYO


SOURCE = SourceDeclaration(
    name="klaviyo",
    connector="klaviyo",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    days_per_run=1,
    max_runtime=timedelta(hours=4),
    incremental=True,
    reads=(Reads(frozenset({"segment_members"}), "weekly"), Reads(prunes, "weekly")),
    rows="Klaviyo events",
)
