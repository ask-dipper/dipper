"""Postscript connector declaration for ingestion."""

from collections.abc import Mapping
from datetime import timedelta

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.reads import Reads, prunes
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.postscript.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.postscript import source as postscript

    return {spec.name: spec.columns() for spec in postscript.SPECS}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.postscript.source import POSTSCRIPT

    return POSTSCRIPT


SOURCE = SourceDeclaration(
    name="postscript",
    connector="postscript",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    max_runtime=timedelta(hours=4),
    reads=(Reads(prunes, "weekly"),),
    rows="Postscript subscribers and keywords",
)
