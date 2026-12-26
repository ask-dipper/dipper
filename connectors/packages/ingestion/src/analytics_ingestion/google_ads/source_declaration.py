"""Google Ads connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.google_ads.settings import SETTINGS
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.google_ads import tables

    return {
        name: {**tables.CUSTOMER_COLUMN, **tables.columns(table)}
        for name, table in {**tables.ENTITIES, **tables.REPORTS}.items()
    }


def _loader(
    config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.google_ads.source import windowed

    return windowed(config.reporting_time_zone)


SOURCE = SourceDeclaration(
    name="google_ads",
    connector="google_ads",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    rerun_days=30,
    days_per_run=14,
    rows="Google Ads report stats",
)
