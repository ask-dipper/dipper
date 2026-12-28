"""Gumroad connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.gumroad.settings import SETTINGS
from analytics_ingestion.kit.reads import Reads
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.gumroad import tables as gumroad_tables

    return {spec.name: spec.columns() for spec in gumroad_tables.SPECS}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.gumroad.source import GUMROAD

    return GUMROAD


SOURCE = SourceDeclaration(
    name="gumroad",
    connector="gumroad",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    rerun_days=3,
    reads=(Reads(frozenset({"sales", "payouts"}), weekly_days=35),),
    rows="Gumroad sales, payouts, products and subscribers",
)
