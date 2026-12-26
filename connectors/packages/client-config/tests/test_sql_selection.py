"""The two SQL sources publish and parse the same snapshot selection."""

from typing import cast

import pytest
import yaml
from jsonschema import Draft202012Validator, ValidationError, validate

from analytics_client_config import DEFAULT_REGISTRY, ConfigError, SqlSnapshot, parse
from analytics_client_config.sources import bigquery, snowflake
from tests.test_config import MINIMAL

WINDOW: dict[str, object] = {"window_column": "updated_at", "primary_key": ["id"]}


def _table(source: str, table: dict[str, object]) -> tuple[str, dict[str, object]]:
    declaration = bigquery.SOURCE if source == "bigquery" else snowflake.SOURCE
    sample = cast(dict[str, object], next(iter(declaration.sample.values())))
    body: dict[str, object] = {**sample, "tables": {"t": table}}
    text = MINIMAL + yaml.safe_dump({"sources": {source: {"vendor": body}}})
    return text, body


@pytest.mark.parametrize("source", ["bigquery", "snowflake"])
@pytest.mark.parametrize(
    "table",
    [
        {"columns": []},
        {"columns": ["id", "id"]},
        {"columns": ["record.id"]},
        {"row_filter": {"column": "kind"}},
        {"row_filter": {"column": "kind", "equals": 2}},
        {"row_filter": {"column": "lower(kind)", "equals": "x"}},
        {"row_filter": {"column": "kind", "equals": "x", "or": "y"}},
        {**WINDOW, "columns": ["id"]},
        {**WINDOW, "row_filter": {"column": "kind", "equals": "x"}},
    ],
)
def test_invalid_sql_selection(source: str, table: dict[str, object]) -> None:
    text, body = _table(source, table)
    block = DEFAULT_REGISTRY.blocks[f"sources.{source}.<connection>"]
    with pytest.raises(ValidationError):
        validate(body, block, cls=Draft202012Validator)
    with pytest.raises(ConfigError, match=r"tables\.t"):
        _ = parse(text)


@pytest.mark.parametrize("source", ["bigquery", "snowflake"])
def test_select_a_snapshot(source: str) -> None:
    text, body = _table(
        source,
        {
            "columns": ["id"],
            "row_filter": {"column": "kind", "equals": " A "},
            "keep_history": True,
        },
    )
    validate(
        body,
        DEFAULT_REGISTRY.blocks[f"sources.{source}.<connection>"],
        cls=Draft202012Validator,
    )
    sources = parse(text).sources
    table = (
        sources.connections_of(bigquery.SOURCE)["vendor"]
        if source == "bigquery"
        else sources.connections_of(snowflake.SOURCE)["vendor"]
    ).tables["t"]
    assert isinstance(table, SqlSnapshot)
    assert table.columns == ("id",)
    assert table.row_filter and table.row_filter.equals == " A "


@pytest.mark.parametrize("value", [True, False])
def test_bigquery_can_check_a_retained_snapshot(value: bool) -> None:
    text, body = _table(
        "bigquery", {"keep_history": True, "verify_snapshot_size": value}
    )
    block = DEFAULT_REGISTRY.blocks["sources.bigquery.<connection>"]
    validate(body, block, cls=Draft202012Validator)
    table = parse(text).sources.connections_of(bigquery.SOURCE)["vendor"].tables["t"]
    assert isinstance(table, SqlSnapshot)
    assert table.verify_snapshot_size is value


@pytest.mark.parametrize(
    ("source", "table"),
    [
        ("snowflake", {"keep_history": True, "verify_snapshot_size": True}),
        ("bigquery", {"verify_snapshot_size": True}),
        ("bigquery", {"keep_history": False, "verify_snapshot_size": False}),
        ("bigquery", {"keep_history": True, "verify_snapshot_size": "yes"}),
        ("bigquery", {"keep_history": True, "verify_snapshot_size": None}),
        ("bigquery", {**WINDOW, "verify_snapshot_size": True}),
    ],
)
def test_size_check_needs_retained_bigquery_snapshot(
    source: str, table: dict[str, object]
) -> None:
    test_invalid_sql_selection(source, table)
