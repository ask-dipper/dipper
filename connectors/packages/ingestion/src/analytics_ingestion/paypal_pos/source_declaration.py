"""PayPal POS connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig

from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.paypal_pos.settings import SETTINGS
from analytics_ingestion.registry import Declared, SourceDeclaration


def _declared() -> Declared:
    from analytics_ingestion.paypal_pos.source import SPECS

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
    from analytics_ingestion.paypal_pos.source import PAYPAL_POS

    return PAYPAL_POS


SOURCE = SourceDeclaration(
    name="paypal_pos",
    connector="paypal_pos",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    incremental=True,
    # Starting a run takes longer than reading a week of sales.
    days_per_run=90,
    rows="PayPal POS purchases",
)
