"""The two SQL sources publish and parse the same snapshot selection."""

from typing import cast

import pytest
import yaml
from jsonschema import Draft202012Validator, ValidationError, validate

from analytics_client_config import DEFAULT_REGISTRY, ConfigError, parse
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
        {"keep_history": True, "columns": ["id"]},
        {"keep_history": True, "row_filter": {"column": "kind", "equals": "x"}},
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
