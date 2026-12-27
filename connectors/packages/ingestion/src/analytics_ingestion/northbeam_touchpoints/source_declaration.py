"""Northbeam customer journey CSV reports."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig
from analytics_client_config.sources import northbeam_touchpoints as touchpoints_config

from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.northbeam_touchpoints.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.northbeam_touchpoints.source import COLUMNS, TABLE

    return {TABLE.name: COLUMNS}


def _loader(
    config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.northbeam_touchpoints.source import windowed

    options = config.sources.get(touchpoints_config.SOURCE)
    assert options is not None
    return windowed(options.history_start)


SOURCE = SourceDeclaration(
    name="northbeam_touchpoints",
    connector="northbeam_touchpoints",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    rerun_days=2,
    rows="Northbeam customer journey touchpoints",
)
