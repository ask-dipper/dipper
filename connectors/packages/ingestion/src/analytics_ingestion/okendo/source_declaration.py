"""Okendo connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.okendo.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.okendo import source as okendo

    return {okendo.SPEC.name: okendo.SPEC.columns()}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.okendo.source import OKENDO

    return OKENDO


SOURCE = SourceDeclaration(
    name="okendo",
    connector="okendo",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
)
