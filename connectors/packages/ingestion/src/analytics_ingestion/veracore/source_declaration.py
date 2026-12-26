"""VeraCore connector declaration for ingestion."""

from collections.abc import Mapping

from analytics_client_config import ClientConfig
from analytics_client_config.sources.veracore import VeraCore

from analytics_ingestion.kit.reads import Reads
from analytics_ingestion.kit.schema import columns
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import Declared, SourceDeclaration
from analytics_ingestion.veracore.settings import SETTINGS


def _declared() -> Declared:
    from analytics_ingestion.veracore import tables as veracore_tables
    from analytics_ingestion.veracore.report_tables import REPORTS

    return {
        **{name: report.columns() for name, report in REPORTS.items()},
        **{name: table.columns() for name, table in veracore_tables.TABLES.items()},
        **{
            f"{name}__{child}": columns(fields)
            for name, table in veracore_tables.TABLES.items()
            for child, fields in table.nested.items()
        },
    }


def _loader(
    config: ClientConfig, _env: Mapping[str, str], connection: str | None
) -> WindowedSource:
    from analytics_ingestion.veracore.source import source

    assert connection is not None
    return source(connection, config.reporting_time_zone)


def _reads(options: object) -> tuple[Reads, ...]:
    assert isinstance(options, VeraCore)
    receipts = Reads(frozenset({"receipts"}), "daily")
    if not options.refresh_stock_reports:
        return (receipts,)
    # Only the two reports, never the full inventory endpoint or offers.
    stock = Reads(frozenset({"inventory_balances", "backorders_detail"}), "refresh")
    return receipts, stock


SOURCE = SourceDeclaration(
    name="veracore",
    connector="veracore",
    settings=SETTINGS,
    loader=_loader,
    declared_columns=_declared,
    shared_staging=True,
    rerun_days=3,
    incremental=True,
    reads=_reads,
)
