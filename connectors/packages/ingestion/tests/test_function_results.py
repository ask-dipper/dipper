"""The load of a table another tool worked out (ADR 0122)."""

import json
from pathlib import Path

import dagster as dg
import duckdb
import pytest
from analytics_client_config.run_tags import DATASET, JOB_ROLE, LOADS_RAW, STARTABLE

from analytics_ingestion.defs.function_results import (
    JOB_NAME,
    METADATA,
    build_definitions,
    job,
)
from tests.dagster_runs import report
from tests.source_environment import write_settings

RESULT = "0b6f7f3e-5b0e-4f6b-9f0a-2f1f3c0d9a11"
COLUMNS = [
    {"name": "customer_id", "type": "string"},
    {"name": "score", "type": "number"},
    {"name": "at_risk", "type": "boolean"},
    {"name": "last_order", "type": "time"},
]
ROWS: list[list[object]] = [
    ["c1", 0.25, False, "2026-12-01T10:00:00"],
    ["c2", 1, True, None],
]


@pytest.fixture
def folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    found = tmp_path / "results"
    found.mkdir()
    env = {**write_settings(tmp_path), "ANALYTICS_FUNCTION_RESULTS": str(found)}
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    return found


def leave(
    folder: Path,
    rows: list[list[object]] = ROWS,
    columns: list[dict[str, str]] = COLUMNS,
    count: int | None = None,
) -> None:
    header = {"columns": columns, "rows": len(rows) if count is None else count}
    lines = [json.dumps(each) for each in (header, *rows)]
    _ = (folder / f"{RESULT}.jsonl").write_text("\n".join(lines) + "\n")


def run(table: str = "churn", result: str = RESULT) -> dg.ExecuteInProcessResult:
    config = {"table": table, "result": result}
    return job.execute_in_process(
        run_config={"ops": {"load_function_result": {"config": config}}}
    )


def stored(folder: Path, sql: str) -> list[tuple[object, ...]]:
    path = folder.parent / "state" / "functions" / "local" / "functions.duckdb"
    with duckdb.connect(str(path), read_only=True) as db:
        return db.execute(sql).fetchall()


TYPES = (
    "select column_name, data_type from information_schema.columns "
    "where table_schema = 'raw_functions' and table_name = 'churn' "
    "and column_name not like '_dlt%' order by ordinal_position"
)
SCORES = "select customer_id, score from raw_functions.churn order by 1"


def test_a_result_becomes_a_table_with_the_types_it_gives(folder: Path) -> None:
    leave(folder)

    result = run()

    assert result.success
    # The rows can be personal, so the loaded package keeps none of them.
    working = folder.parent / "state"
    assert not list(working.rglob("*.parquet"))
    assert not list(working.rglob("completed_jobs/*"))
    reported = report(result)
    assert set(reported) == set(METADATA)
    assert reported["dataset"] == "raw_functions"
    assert reported["rows"] == 2
    assert stored(folder, TYPES) == [
        ("customer_id", "VARCHAR"),
        ("score", "DOUBLE"),
        ("at_risk", "BOOLEAN"),
        ("last_order", "TIMESTAMP WITH TIME ZONE"),
    ]
    assert stored(folder, SCORES) == [("c1", 0.25), ("c2", 1.0)]
    (made,) = result.get_asset_materialization_events()
    assert made.asset_key == dg.AssetKey(["raw", "functions", "churn"])


def test_the_next_result_replaces_the_rows_and_leaves_other_tables(
    folder: Path,
) -> None:
    leave(folder)
    _ = run()
    _ = run("ltv")
    leave(folder, [["c3", None, None, None]])
    _ = run()

    assert stored(folder, SCORES) == [("c3", None)]
    assert stored(folder, "select count(*) from raw_functions.ltv") == [(2,)]


def test_a_large_result_arrives_whole(folder: Path) -> None:
    leave(folder, [[f"c{n}", n, None, None] for n in range(1, 12_346)])
    _ = run()

    found = stored(folder, "select count(*), sum(score) from raw_functions.churn")
    assert found == [(12_345, 12_345 * 12_346 / 2)]


@pytest.mark.parametrize(
    ("rows", "columns", "count", "reason"),
    [
        ([], COLUMNS, None, "no rows"),
        (ROWS, COLUMNS, 3, "cut off"),
        (ROWS, COLUMNS, 1, "more rows"),
        ([["c1"]], COLUMNS, None, "a value for each column"),
        ([["x"]], [{"name": "A b", "type": "string"}], None, "lowercase"),
        ([["x"]], [{"name": "a", "type": "blob"}], None, "one of the types"),
        (
            [["c9"]],
            [{"name": "score", "type": "string"}],
            None,
            "held double and now comes as text",
        ),
    ],
)
def test_a_refused_result_leaves_the_rows_there_were(
    folder: Path,
    rows: list[list[object]],
    columns: list[dict[str, str]],
    count: int | None,
    reason: str,
) -> None:
    leave(folder)
    _ = run()
    leave(folder, rows, columns, count)

    with pytest.raises(dg.Failure, match=reason):
        _ = run()

    assert stored(folder, SCORES) == [("c1", 0.25), ("c2", 1.0)]


def test_a_value_of_another_type_fails_without_quoting_it(folder: Path) -> None:
    leave(folder)
    _ = run()
    leave(folder, [["c3", "ada@example.com", None, None]])

    with pytest.raises(dg.Failure) as failed:
        _ = run()

    assert "ada@example.com" not in str(failed.value.description)
    assert stored(folder, SCORES) == [("c1", 0.25), ("c2", 1.0)]
    # What it left behind doesn't stop the next one.
    leave(folder, [["c4", 1, None, None]])
    _ = run()
    assert stored(folder, SCORES) == [("c4", 1.0)]


@pytest.mark.parametrize(
    ("table", "result", "reason"),
    [
        ("churn", "../secrets/shopify", "named by an ID"),
        ("churn", RESULT.replace("0", "1"), "gone"),
        ("Churn; drop", RESULT, "lowercase"),
        ("churn__scores", RESULT, "single underscores"),
    ],
)
def test_a_run_names_only_a_result_and_a_table(
    folder: Path, table: str, result: str, reason: str
) -> None:
    leave(folder)

    with pytest.raises(dg.Failure, match=reason):
        _ = run(table, result)


def test_it_is_a_load_that_registers_where_the_folder_is() -> None:
    assert not build_definitions({}).jobs
    found = build_definitions({"ANALYTICS_FUNCTION_RESULTS": "/results"})
    assert [each.name for each in found.jobs or []] == [JOB_NAME]
    # The role lists it, and the raw-data tag has a dbt build follow it (ADR 0101).
    assert {**STARTABLE, **LOADS_RAW}.items() <= job.run_tags.items()
    assert job.tags[JOB_ROLE] == "load"
    assert job.tags[DATASET] == "raw_functions"
