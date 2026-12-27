"""Klaviyo connector declaration for ingestion."""

from collections.abc import Mapping
from datetime import timedelta

from analytics_client_config import ClientConfig
from analytics_client_config.sources import klaviyo as klaviyo_config

from analytics_ingestion.kit.reads import Reads, prunes
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.klaviyo.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration, named_columns


def _declared() -> Declared:
    from analytics_ingestion.klaviyo import source as klaviyo

    return {table.name: named_columns(table.columns) for table in klaviyo.TABLES}


def _loader(
    config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.klaviyo.source import configured

    options = config.sources.get(klaviyo_config.SOURCE)
    assert options is not None
    return configured(load_updated_profiles=options.load_updated_profiles)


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


def _audience_columns() -> Declared:
    from analytics_ingestion.klaviyo.audience import TABLES

    return {table.name: named_columns(table.columns) for table in TABLES}


def _audience(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.klaviyo.audience import AUDIENCE

    return AUDIENCE


SOURCES = (
    SOURCE,
    SourceDeclaration(
        name="klaviyo_audience",
        connector="klaviyo",
        settings=SETTINGS,
        loader=_audience,
        declared_columns=_audience_columns,
        # Leave room for the account and reporting calendars to differ.
        days_per_run=59,
        max_runtime=timedelta(hours=4),
        rows="Klaviyo form and segment reports",
    ),
)
