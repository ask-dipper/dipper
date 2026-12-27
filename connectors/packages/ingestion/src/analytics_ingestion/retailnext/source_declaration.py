"""RetailNext connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration
from analytics_ingestion.retailnext.settings import SETTINGS


def _declared() -> Declared:
    from analytics_ingestion.retailnext.source import COLUMNS

    return {"traffic": COLUMNS}


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.retailnext.source import RETAILNEXT

    return RETAILNEXT


SOURCE = SourceDeclaration(
    name="retailnext",
    connector="retailnext",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
)
