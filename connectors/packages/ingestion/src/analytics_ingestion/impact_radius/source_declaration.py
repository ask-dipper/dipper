"""Impact Radius connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.impact_radius.settings import SETTINGS
from analytics_ingestion.kit.reads import Reads
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import SourceDeclaration


def _loader(
    _config: ClientConfig, _env: Mapping[str, str], _connection: str | None
) -> WindowedSource:
    from analytics_ingestion.impact_radius.source import windowed

    return windowed()


SOURCE = SourceDeclaration(
    name="impact_radius",
    connector="impact_radius",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=None,
    incremental=True,
    reads=(Reads(frozenset({"actions"}), weekly_days=30),),
    rows="Impact actions",
)
