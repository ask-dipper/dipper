"""Fairing connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.fairing.settings import SETTINGS
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.fairing.source import SPECS

    return {spec.name: spec.columns() for spec in SPECS}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.fairing.source import FAIRING

    return FAIRING


SOURCE = SourceDeclaration(
    name="fairing",
    connector="fairing",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
)
