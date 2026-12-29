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
class FilteredSheets:
    prefixes: tuple[str, ...]
    # None selects the active sheet. It is only allowed with a filename filter.
    sheets: tuple[str, ...] | None


type Choice = tuple[str, ...] | FilteredSheets


@dataclass(frozen=True)
class Bill:
    vendor_scope: str
    xlsx_worksheet: str | None
    schedule: Refresh | None
    history_start: date
    # An empty tuple means the explicit "only" choice, never all worksheets.
    xlsx_by_vendor: dict[str, Choice] = field(default_factory=dict)


_VENDOR = r"009[A-Za-z0-9]{1,40}"


_PREFIX = r"[^\s/\\\x00-\x1f\x7f][^/\\\x00-\x1f\x7f]{0,79}"


def _strings(options: Reader, key: str, pattern: str) -> tuple[str, ...]:
    value = options.raw(key)
    if not isinstance(value, list) or not 1 <= len(cast(list[object], value)) <= 8:
        raise options.error("expected 1 to 8 entries", key)
    result: list[str] = []
    for item in cast(list[object], value):
        if (
            not isinstance(item, str)
            or not re.fullmatch(pattern, item)
            or item in result
        ):
            raise options.error("expected distinct valid entries", key)
        result.append(item)
    return tuple(result)


def _titles(options: Reader, key: str) -> tuple[str, ...]:
    return () if options.raw(key) == "only" else _strings(options, key, _TITLE)


def _choice(options: Reader, vendor: str) -> Choice:
    if not isinstance(options.raw(vendor), dict):
        return _titles(options, vendor)
    rule = options.child(vendor)
    rule.only("prefixes", "sheets")
    return FilteredSheets(
        _strings(rule, "prefixes", _PREFIX),
        None if rule.raw("sheets") == "active" else _titles(rule, "sheets"),
    )


def _worksheets(source: Reader, scope: str) -> dict[str, Choice]:
    if not source.has("xlsx_by_vendor"):
        return {}
    options = source.child("xlsx_by_vendor")
    if source.has("xlsx_worksheet") or not options.values:
        raise options.error("provide vendor choices instead of xlsx_worksheet")
    result: dict[str, Choice] = {}
    for vendor in options.names(re.compile(_VENDOR)):
        if vendor not in scope.split(","):
            raise options.error("vendor must be listed in vendor_scope", vendor)
        result[vendor] = _choice(options, vendor)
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


def _list_schema(pattern: str) -> Schema:
    return {
        "type": "array",
        "minItems": 1,
        "maxItems": 8,
        "uniqueItems": True,
        "items": {"type": "string", "pattern": f"^{pattern}$"},
    }


def _schema(rules: Rules) -> Schema:
    sheets = [{"const": "only"}, _list_schema(_TITLE)]
    filtered = object_schema(
        {
            "prefixes": _list_schema(_PREFIX),
            "sheets": {"oneOf": [*sheets, {"const": "active"}]},
        },
        ("prefixes", "sheets"),
        empty=False,
    )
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
                    "exact titles. To limit downloads by case-sensitive filename "
                    "prefix, give prefixes and sheets. Only there, sheets can "
                    "also be 'active' for the workbook's active sheet. "
                    "No matching titles skips the workbook; a partial match "
                    "fails. Use instead of xlsx_worksheet."
                ),
                "type": "object",
                "minProperties": 1,
                "maxProperties": 50,
                "propertyNames": {"pattern": f"^{_VENDOR}$"},
                "additionalProperties": {"oneOf": [*sheets, filtered]},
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
