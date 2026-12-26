"""Snapshot selection must happen in the source query, not on loaded rows."""

from dataclasses import replace
from pathlib import Path

import pytest
from analytics_client_config import SqlFilter, SqlSnapshot
from sqlalchemy import event

from analytics_ingestion.kit.windowed import load
from tests import bigquery_fakes as bq
from tests import snowflake_fakes as sf
from tests.duckdb_reads import source_rows
from tests.test_sql_grain import END, FIRST, NEXT


@pytest.mark.parametrize("adapter", ["bigquery", "snowflake"])
@pytest.mark.parametrize("history", [False, True])
def test_selection_before_fetch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, adapter: str, history: bool
) -> None:
    value = "A' OR 1=1 --"
    tables = {
        "items": SqlSnapshot(
            history, columns=("id",), row_filter=SqlFilter("kind", value)
        )
    }
    if adapter == "bigquery":
        fake: bq.FakeBigQuery | sf.FakeSnowflake = bq.FakeBigQuery(tmp_path).install(
            monkeypatch
        )
        source = bq.goodday(replace(bq.CONNECTION, tables=tables))
        env = bq.environment(tmp_path)
    else:
        fake = sf.FakeSnowflake(tmp_path).install(monkeypatch)
        source = sf.heap(replace(sf.CONNECTION, tables=tables))
        env = sf.environment(tmp_path)
    fake.run(
        "create table items (id integer, kind text, notes text)",
        "insert into items values (1, 'A'' OR 1=1 --', 'private'), (2, 'B', 'private')",
    )
    reads: list[str] = []

    def capture(*args: object) -> None:
        query = str(args[2])
        if query.startswith("SELECT") and "items" in query:
            reads.append(query)
            assert value not in query
            assert value in str(args[3])

    event.listen(fake.engine, "before_cursor_execute", capture)
    _ = load(source, env, FIRST)
    fake.run("update items set kind = case id when 2 then 'A'' OR 1=1 --' else 'B' end")
    _ = load(source, env, (NEXT, END))
    if history:
        # Re-read just the second snapshot after its last match disappears.
        fake.run("update items set kind = 'B'")
        _ = load(source, env, (NEXT, END))
    assert len(reads) == (3 if history else 2)
    for query in reads:
        projection, _, condition = query.partition("WHERE")
        assert "kind" in condition
        assert not any(name in projection for name in ("kind", "notes", "*"))
    raw = "raw_" + source.name.replace(".", "_")
    rows = source_rows(tmp_path, source.name, f"select id from {raw}.items order by id")
    assert rows == ([(1,)] if history else [(2,)])
    assert not source_rows(
        tmp_path,
        source.name,
        "select column_name from information_schema.columns "
        f"where table_schema = '{raw}' and table_name = 'items' "
        "and column_name in ('kind','notes')",
    )


def test_first_empty_history_read_has_no_copy_to_replace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = bq.FakeBigQuery(tmp_path).install(monkeypatch)
    fake.run(
        "create table items (id integer, kind text)",
        "insert into items values (1, 'B')",
    )
    spec = SqlSnapshot(True, columns=("id",), row_filter=SqlFilter("kind", "A"))
    source = bq.goodday(replace(bq.CONNECTION, tables={"items": spec}))
    env = bq.environment(tmp_path)
    assert load(source, env, FIRST)["items_rows"] == 0
    fake.run("update items set kind = 'A'")
    assert load(source, env, FIRST)["items_rows"] == 1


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
        (SqlSnapshot(True, columns=("_snapshot_at",)), "conflict"),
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
