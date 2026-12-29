"""BILL AP: a vendor selection is always explicit."""

import re
from dataclasses import dataclass, field
from datetime import date
from typing import cast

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
    # An empty tuple means the explicit "only" choice, never all worksheets.
    xlsx_by_vendor: dict[str, tuple[str, ...]] = field(default_factory=dict)


_VENDOR = r"009[A-Za-z0-9]{1,40}"


def _titles(options: Reader, vendor: str) -> tuple[str, ...]:
    value = options.raw(vendor)
    if value == "only":
        return ()
    if not isinstance(value, list) or not 1 <= len(cast(list[object], value)) <= 8:
        raise options.error("expected only or 1 to 8 worksheet titles", vendor)
    titles: list[str] = []
    for title in cast(list[object], value):
        if (
            not isinstance(title, str)
            or not re.fullmatch(_TITLE, title)
            or title in titles
        ):
            raise options.error("expected distinct valid worksheet titles", vendor)
        titles.append(title)
    return tuple(titles)


def _worksheets(source: Reader, scope: str) -> dict[str, tuple[str, ...]]:
    if not source.has("xlsx_by_vendor"):
        return {}
    options = source.child("xlsx_by_vendor")
    if source.has("xlsx_worksheet") or not options.values:
        raise options.error("provide vendor choices instead of xlsx_worksheet")
    result: dict[str, tuple[str, ...]] = {}
    for vendor in options.names(re.compile(_VENDOR)):
        if vendor not in scope.split(","):
            raise options.error("vendor must be listed in vendor_scope", vendor)
        result[vendor] = _titles(options, vendor)
    return result


def _parse(source: Reader, rules: Rules) -> Bill:
    source.only(
        "history_start", "vendor_scope", "xlsx_worksheet", "xlsx_by_vendor", "schedule"
    )
    scope = source.text("vendor_scope", re.compile(_SCOPE))
    return Bill(
        scope,
        source.optional_text("xlsx_worksheet", re.compile(_TITLE)),
        rules.schedule(source),
        source.day("history_start"),
        _worksheets(source, scope),
    )


def _schema(rules: Rules) -> Schema:
    block = object_schema(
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
            "xlsx_by_vendor": {
                "description": (
                    "Opt in to raw cells (potential PII) per listed vendor ID: "
                    "'only' for single-sheet workbooks, or an ordered list of "
                    "exact titles. No matching titles skips the workbook; "
                    "a partial match fails. Use instead of xlsx_worksheet."
                ),
                "type": "object",
                "minProperties": 1,
                "maxProperties": 50,
                "propertyNames": {"pattern": f"^{_VENDOR}$"},
                "additionalProperties": {
                    "oneOf": [
                        {"const": "only"},
                        {
                            "type": "array",
                            "minItems": 1,
                            "maxItems": 8,
                            "uniqueItems": True,
                            "items": {"type": "string", "pattern": f"^{_TITLE}$"},
                        },
                    ]
                },
            },
            "history_start": day_schema(
                "First day of bill updates in the reporting time zone."
            ),
            "schedule": schedule_schema(rules),
        },
        ("vendor_scope", "history_start"),
        empty=False,
    )
    block["not"] = {
        "required": ["xlsx_by_vendor"],
        "anyOf": [
            {"required": ["xlsx_worksheet"]},
            {"properties": {"vendor_scope": {"const": "ALL"}}},
        ],
    }
    return block


SOURCE = SourceDeclaration(
    name="bill",
    connector="bill",
    lane="daily",
    parse=_parse,
    schema=_schema,
    windowed=True,
    sample={"vendor_scope": "009Example", **SAMPLE_WINDOW},
)
