"""BILL worksheet choices must be explicit and inside the vendor selection."""

from collections.abc import Mapping, Sequence

import pytest
import yaml
from jsonschema import Draft202012Validator, ValidationError, validate

from analytics_client_config import DEFAULT_REGISTRY, ConfigError, parse
from analytics_client_config.sources.bill import SOURCE, FilteredSheets
from tests.test_config import MINIMAL

BASE = {"vendor_scope": "009Alpha,009Beta", "history_start": "2026-01-01"}
SCHEMA = DEFAULT_REGISTRY.blocks["sources.bill"]
type Json = str | Mapping[str, Json] | Sequence[Json]


def _file(choices: Mapping[str, object]) -> str:
    return MINIMAL + yaml.safe_dump({"sources": {"bill": {**BASE, **choices}}})


def test_vendor_specific_selection_preserves_order() -> None:
    choices = {"xlsx_by_vendor": {"009Alpha": "only", "009Beta": ["Info", "Items"]}}
    validate({**BASE, **choices}, SCHEMA, cls=Draft202012Validator)
    bill = parse(_file(choices)).sources.get(SOURCE)
    assert bill is not None
    assert bill.xlsx_by_vendor == {"009Alpha": (), "009Beta": ("Info", "Items")}


@pytest.mark.parametrize(
    "choices",
    [
        {"xlsx_by_vendor": {}},
        {"xlsx_by_vendor": {"009Alpha": []}},
        {"xlsx_by_vendor": {"009Alpha": [" "]}},
        {"xlsx_by_vendor": {"009Alpha": ["Tab", "Tab"]}},
        {"xlsx_by_vendor": {"009Alpha": "all"}},
        {"xlsx_by_vendor": {"009Alpha": "only"}, "xlsx_worksheet": "Tab"},
        {"xlsx_by_vendor": {"other": "only"}},
        {"xlsx_by_vendor": {"009Alpha": "only"}, "vendor_scope": "ALL"},
    ],
)
def test_invalid_vendor_choices(choices: Mapping[str, Json]) -> None:
    with pytest.raises(ValidationError):
        validate({**BASE, **choices}, SCHEMA, cls=Draft202012Validator)
    with pytest.raises(ConfigError, match="xlsx_by_vendor"):
        _ = parse(_file(choices))


def test_no_opt_in_for_a_vendor_outside_the_scope() -> None:
    with pytest.raises(ConfigError, match="vendor_scope"):
        _ = parse(_file({"xlsx_by_vendor": {"009Else": "only"}}))


def test_match_by_prefix_only_with_a_sheet_choice() -> None:
    choices = {
        "xlsx_by_vendor": {
            "009Alpha": {"prefixes": ["Invoice-", "Summary "], "sheets": "active"},
            "009Beta": {"prefixes": ["Daily"], "sheets": ["Items", "Summary"]},
        }
    }
    validate({**BASE, **choices}, SCHEMA, cls=Draft202012Validator)
    bill = parse(_file(choices)).sources.get(SOURCE)
    assert bill is not None
    assert bill.xlsx_by_vendor == {
        "009Alpha": FilteredSheets(("Invoice-", "Summary "), None),
        "009Beta": FilteredSheets(("Daily",), ("Items", "Summary")),
    }


@pytest.mark.parametrize(
    "rule",
    [
        "active",
        {"prefixes": ["Report"]},
        {"prefixes": [], "sheets": "active"},
        {"prefixes": ["  "], "sheets": "active"},
        {"prefixes": ["A", "A"], "sheets": ["List"]},
        {"prefixes": ["A\nB"], "sheets": "only"},
        {"prefixes": ["path/name"], "sheets": "only"},
        {"prefixes": ["Invoice"], "sheets": "all"},
        {"prefixes": ["Invoice"], "sheets": [], "other": True},
    ],
)
def test_invalid_filename_rule(rule: Json) -> None:
    choice = {"xlsx_by_vendor": {"009Alpha": rule}}
    with pytest.raises(ValidationError):
        validate({**BASE, **choice}, SCHEMA, cls=Draft202012Validator)
    with pytest.raises(ConfigError, match="xlsx_by_vendor"):
        _ = parse(_file(choice))
