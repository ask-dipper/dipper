"""Gorgias connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.gorgias.settings import SETTINGS
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.gorgias.tables import SPECS

    return {spec.name: spec.columns() for spec in SPECS}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.gorgias.source import GORGIAS

    return GORGIAS


SOURCE = SourceDeclaration(
    name="gorgias",
    connector="gorgias",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    incremental=True,
    rows="Gorgias ticket updates",
)
