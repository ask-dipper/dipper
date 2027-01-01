"""A BigQuery connection for one window: SQLite stands in for BigQuery and
local DuckDB is the destination, with no credentials or paid queries."""

import json
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import pytest
from analytics_client_config import SqlSnapshot, SqlWindowedTable

from analytics_ingestion.bigquery.source import connect, engine_from_info
from analytics_ingestion.kit.windowed import load
from tests.bigquery_fakes import (
    CONNECTION,
    FakeBigQuery,
    environment,
    goodday,
    raw_file,
)
from tests.duckdb_reads import raw_rows

START = datetime(2026, 1, 5, tzinfo=UTC)
END = datetime(2026, 1, 6, tzinfo=UTC)


def test_invalid_credential_error_hides_its_contents() -> None:
    with pytest.raises(ValueError, match="credential is invalid") as error:
        engine_from_info("billing", "US", {"private_key": "secret-marker"})
    assert "secret-marker" not in str(error.value)
    assert error.value.__cause__ is None


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return raw_rows(raw_file(root), sql)


def test_a_table_named_like_another_tables_keys_is_refused() -> None:
    tables = {**CONNECTION.tables, "orders_keys": SqlSnapshot()}
    with pytest.raises(ValueError, match="keys"):
        _ = goodday(replace(CONNECTION, tables=tables))


def test_a_window_column_the_table_lacks_fails_the_load(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _ = FakeBigQuery(tmp_path).install(monkeypatch)
    tables = {"orders": SqlWindowedTable("changed_at", ("order_id",))}
    found = goodday(replace(CONNECTION, tables=tables))

    with pytest.raises(Exception, match="has no column changed_at"):
        _ = load(found, environment(tmp_path), (START, END))


def test_settings_are_checked_before_any_query(tmp_path: Path) -> None:
    env = environment(tmp_path)
    key = tmp_path / "secrets" / "bigquery_goodday.json"
    key.write_text(json.dumps({"type": "service_account"}))
    with pytest.raises(ValueError, match="bigquery_goodday.json must set"):
        _ = connect(env, "goodday", CONNECTION)
    key.unlink()
    with pytest.raises(ValueError, match="bigquery_goodday.json"):
        _ = connect(env, "goodday", CONNECTION)
