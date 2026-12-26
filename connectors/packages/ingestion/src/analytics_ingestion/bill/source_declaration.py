"""BILL registration."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig
from analytics_client_config.sources import bill

from analytics_ingestion.bill.settings import SETTINGS
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.bill.tables import SPECS

    return {spec.name: spec.columns() for spec in SPECS}


def _loader(
    config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.bill.source import windowed

    options = config.sources.get(bill.SOURCE)
    assert options is not None
    return windowed(options)


SOURCE = SourceDeclaration(
    name="bill",
    connector="bill",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    days_per_run=1,
    rows="updated BILL bills and their documents",
)
