"""Patreon connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.patreon.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.patreon import tables as patreon_tables

    return {spec.name: spec.columns() for spec in patreon_tables.SPECS}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.patreon.source import PATREON

    return PATREON


SOURCE = SourceDeclaration(
    name="patreon",
    connector="patreon",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    rows="Patreon campaigns, tiers, members, pledge events and posts",
)
