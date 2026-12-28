"""Postscript Prequel connector registration."""

from collections.abc import Mapping
from datetime import timedelta

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.schema import columns
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.postscript_prequel.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.postscript_prequel.models import MODELS

    return {m.name: columns(m.raw, m.table.primary_key) for m in MODELS.values()}


def _loader(
    config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_client_config.sources.postscript_prequel import SOURCE as options

    from analytics_ingestion.postscript_prequel.source import windowed

    settings = config.sources.get(options)
    assert settings is not None
    return windowed(settings.history_start)


SOURCE = SourceDeclaration(
    name="postscript_prequel",
    connector="postscript_prequel",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    # The first delivery can contain the whole history and cannot be
    # split into smaller days.
    max_runtime=timedelta(hours=12),
    rows="Postscript export versions",
)
