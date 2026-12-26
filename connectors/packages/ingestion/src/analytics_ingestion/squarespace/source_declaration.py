"""Squarespace connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration
from analytics_ingestion.squarespace.settings import SETTINGS


def _declared() -> Declared:
    from analytics_ingestion.squarespace.source import SPECS

    return {
        **{spec.name: spec.columns() for spec in SPECS},
        **{
            f"{spec.name}__{child}": spec.nested_columns(child)
            for spec in SPECS
            for child in spec.nested
        },
    }


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.squarespace.source import SQUARESPACE

    return SQUARESPACE


SOURCE = SourceDeclaration(
    name="squarespace",
    connector="squarespace",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    incremental=True,
    # Squarespace answers a year in seconds; starting a run takes longer.
    days_per_run=90,
    rows="Squarespace orders and transactions",
)
