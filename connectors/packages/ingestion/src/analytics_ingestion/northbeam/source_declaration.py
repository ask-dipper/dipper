"""Northbeam connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.reads import Reads
from analytics_ingestion.kit.schema import columns
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.northbeam.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.northbeam import source as northbeam

    return {
        northbeam.SALES: columns(northbeam.SALES_FIELDS, northbeam.SALES_KEY),
    }


def _loader(
    config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.northbeam.source import windowed

    return windowed(config.reporting_time_zone)


SOURCE = SourceDeclaration(
    name="northbeam",
    connector="northbeam",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    rerun_days=7,
    reads=(Reads(frozenset({"sales"}), weekly_days=36),),
    rows="Northbeam attributed sales",
)
