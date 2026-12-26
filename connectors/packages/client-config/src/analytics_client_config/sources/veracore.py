"""VeraCore named-connection declaration for client.yaml."""

from dataclasses import dataclass
from datetime import date

from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, Rules
from analytics_client_config.schema import (
    Schema,
    day_schema,
    object_schema,
    schedule_schema,
)
from analytics_client_config.sources import SAMPLE_WINDOW, SourceDeclaration


@dataclass(frozen=True)
class VeraCore:
    history_start: date
    schedule: Refresh | None
    refresh_stock_reports: bool


def _parse(source: Reader, rules: Rules) -> VeraCore:
    source.only("history_start", "schedule", "refresh_stock_reports")
    return VeraCore(
        source.day("history_start"),
        rules.schedule(source),
        source.boolean("refresh_stock_reports", False),
    )


def _schema(rules: Rules) -> Schema:
    return object_schema(
        {
            "history_start": day_schema(
                "The first day of orders, warehouse orders, packages, cancellations "
                "and receipts, in the reporting time zone."
            ),
            "schedule": schedule_schema(rules),
            "refresh_stock_reports": {
                "type": "boolean",
                "description": (
                    "Also run the warehouse balances and open backorders reports on "
                    "each refresh faster than daily. Off by default. Confirm that "
                    "the warehouse permits frequent reports before turning this on."
                ),
            },
        },
        ("history_start",),
        empty=False,
    )


SOURCE = SourceDeclaration(
    name="veracore",
    connector="veracore",
    lane="sub_hourly",
    parse=_parse,
    schema=_schema,
    takes_connections=True,
    windowed=True,
    sample={"oms": SAMPLE_WINDOW},
)
