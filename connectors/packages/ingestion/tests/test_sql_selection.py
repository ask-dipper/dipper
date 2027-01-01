"""Snapshot selection must happen in the source query, not on loaded rows."""

from dataclasses import replace
from pathlib import Path

import pytest
from analytics_client_config import SqlFilter, SqlSnapshot

from analytics_ingestion.kit.windowed import load
from tests import bigquery_fakes as bq
from tests.duckdb_reads import source_rows
from tests.test_sql_grain import END, FIRST, NEXT


@pytest.mark.parametrize(
    "spec,result",
    [
        (SqlSnapshot(columns=("id",)), ("id", [(1,), (2,)])),
        (SqlSnapshot(row_filter=SqlFilter("kind", "A")), ("id, kind", [(1, "A")])),
    ],
)
def test_each_selection_alone(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    spec: SqlSnapshot,
    result: tuple[str, list[tuple[object, ...]]],
) -> None:
    columns, expected = result
    fake = bq.FakeBigQuery(tmp_path).install(monkeypatch)
    fake.run(
        "create table items (id integer, kind text)",
        "insert into items values (1, 'A'), (2, 'B')",
    )
    source = bq.goodday(replace(bq.CONNECTION, tables={"items": spec}))
    env = bq.environment(tmp_path)
    _ = load(source, env, FIRST)
    query = f"select {columns} from raw_bigquery_goodday.items order by id"
    assert source_rows(tmp_path, source.name, query) == expected
    if spec.row_filter:
        fake.run("update items set kind = 'B'")
        _ = load(source, env, (NEXT, END))
        assert not source_rows(tmp_path, source.name, query)


@pytest.mark.parametrize(
    "spec,reason",
    [
        (SqlSnapshot(columns=("bad",)), "has no column bad"),
        (
            SqlSnapshot(columns=("id",), row_filter=SqlFilter("bad", "x")),
            "has no column bad",
        ),
        (SqlSnapshot(columns=("id",), row_filter=SqlFilter("id", "1")), "text column"),
        (SqlSnapshot(columns=("itemId", "item_id")), "conflict"),
        (SqlSnapshot(True, columns=("id",)), "keep_history"),
    ],
)
def test_invalid_selection_fails_before_fetch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, spec: SqlSnapshot, reason: str
) -> None:
    fake = bq.FakeBigQuery(tmp_path).install(monkeypatch)
    fake.run(
        "create table items (id integer, itemId integer, "
        "item_id integer, _snapshot_at text)"
    )
    source = bq.goodday(replace(bq.CONNECTION, tables={"items": spec}))
    with pytest.raises(Exception, match=reason):
        _ = load(source, bq.environment(tmp_path), FIRST)
