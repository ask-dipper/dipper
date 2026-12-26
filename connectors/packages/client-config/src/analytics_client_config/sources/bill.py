"""BILL AP: a vendor selection is always explicit."""

import re
from dataclasses import dataclass
from datetime import date

from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, Rules
from analytics_client_config.schema import (
    Schema,
    day_schema,
    object_schema,
    schedule_schema,
    text_schema,
)
from analytics_client_config.sources import SAMPLE_WINDOW, SourceDeclaration

_SCOPE = r"(?:ALL|009[A-Za-z0-9]{1,40}(?:,009[A-Za-z0-9]{1,40}){0,49})"
_TITLE = r"[^\s\\/:*?\[\]](?:[^\r\n\\/:*?\[\]]{0,29}[^\s\\/:*?\[\]])?"


@dataclass(frozen=True)
class Bill:
    vendor_scope: str
    xlsx_worksheet: str | None
    schedule: Refresh | None
    history_start: date


def _parse(source: Reader, rules: Rules) -> Bill:
    source.only("history_start", "vendor_scope", "xlsx_worksheet", "schedule")
    return Bill(
        source.text("vendor_scope", re.compile(_SCOPE)),
        source.optional_text("xlsx_worksheet", re.compile(_TITLE)),
        rules.schedule(source),
        source.day("history_start"),
    )


def _schema(rules: Rules) -> Schema:
    return object_schema(
        {
            "vendor_scope": text_schema(
                f"^{_SCOPE}$",
                "Comma-separated BILL vendor IDs (up to 50), "
                "or ALL for account-wide access.",
            ),
            "xlsx_worksheet": text_schema(
                f"^{_TITLE}$",
                "Opt in to raw cells (potential PII) by exact worksheet title "
                "in each XLSX. Omit to skip.",
            ),
            "history_start": day_schema(
                "First day of bill updates in the reporting time zone."
            ),
            "schedule": schedule_schema(rules),
        },
        ("vendor_scope", "history_start"),
        empty=False,
    )


SOURCE = SourceDeclaration(
    name="bill",
    connector="bill",
    lane="daily",
    parse=_parse,
    schema=_schema,
    windowed=True,
    sample={"vendor_scope": "009Example", **SAMPLE_WINDOW},
)
