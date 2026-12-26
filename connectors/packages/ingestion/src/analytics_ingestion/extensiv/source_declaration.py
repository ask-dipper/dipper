"""Extensiv connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig
from analytics_client_config.sources import extensiv as extensiv_config

from analytics_ingestion.extensiv.settings import SETTINGS
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.extensiv.tables import SPECS

    return {
        **{spec.name: spec.columns() for spec in SPECS},
        **{
            f"{spec.name}__{child}": spec.nested_columns(child)
            for spec in SPECS
            for child in spec.nested
        },
    }


def _loader(
    config: ClientConfig, _env: Mapping[str, str], connection: str | None
) -> WindowedSource:
    from analytics_ingestion.extensiv.source import source

    assert connection is not None
    return source(
        connection, config.sources.connections_of(extensiv_config.SOURCE)[connection]
    )


SOURCE = SourceDeclaration(
    name="extensiv",
    connector="extensiv",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    shared_staging=True,
    rows="Extensiv orders and receipts",
)
