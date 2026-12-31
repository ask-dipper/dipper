"""What makes a build rebuild tables it could have left in place (ADR 0086)."""

import json
from pathlib import Path

import duckdb
import pytest

from analytics_transformations import dbt_state
from analytics_transformations.defs import dbt_build
from analytics_transformations.manifest_values import mapping, read_json
from tests.client_repository import (
    commit_file,
)
from tests.dbt_state_builds import (
    FROM_NOTHING,
    FROM_ORDERS,
    MARTS,
    add_order,
    load,
    mark_tables,
    marked_tables,
    one_day,
    with_tables,
)
from tests.model_build import rows
from tests.shopify_order_fixtures import GOOD_ORDERS

pytestmark = pytest.mark.dbt("fqn:*", "source:*")


@pytest.fixture(autouse=True)
def _one_day(monkeypatch: pytest.MonkeyPatch) -> None:
    one_day(monkeypatch)


def test_a_new_load_rebuilds_only_the_tables_that_read_its_dataset(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    database, env = with_tables(tmp_path)
    # Neither parent of this test rebuilds, but the kept view sees new rows.
    cross = (
        "select 1 from {{ ref('constant') }} cross join "
        "{{ ref('stg_shopify_orders__order_tags') }} where false\n"
    )
    _ = commit_file(tmp_path / "client", "transform/tests/tags_count.sql", cross)
    _ = dbt_build.build(env, by_sensor=True)
    _ = capsys.readouterr()
    mark_tables(database)
    add_order(database)
    load(database, "2")

    second = dbt_build.build(env, by_sensor=True)
    assert "PASS tags_count" in capsys.readouterr().out
    third = dbt_build.build(env, by_sensor=True)
    assert "PASS tags_count" not in capsys.readouterr().out

    assert second.kept_tables == 1
    assert marked_tables(database) == {FROM_NOTHING}
    assert rows(database, f"select orders from {MARTS}.{FROM_ORDERS}") == [
        (len(GOOD_ORDERS) + 1,)
    ]
    # The build kept the load it read, so the next one leaves both.
    assert third.kept_tables == 2


def _children(database: Path) -> list[str]:
    """The raw tables that hold an order's nested rows."""
    found = rows(
        database,
        "select table_name from information_schema.columns where "
        "table_schema = 'raw_shopify_orders' and column_name = 'order_id' "
        "and table_name <> 'orders'",
    )
    return [str(name) for (name,) in found]


def test_rows_deleted_with_no_new_load_rebuild_the_tables_that_read_them(
    tmp_path: Path,
) -> None:
    database, env = with_tables(tmp_path)
    _ = dbt_build.build(env, by_sensor=True)
    mark_tables(database)
    # A load deletes the orders its source no longer lists after dlt records
    # it, so a build may already have read its mark.
    gone = GOOD_ORDERS[0]["order_id"]
    tables = ("orders", *_children(database))
    with duckdb.connect(str(database)) as con:
        for table in tables:
            _ = con.execute(
                f"delete from raw_shopify_orders.{table} where order_id = ?", [gone]
            )

    built = dbt_build.build(env, by_sensor=True)

    assert built.kept_tables == 1
    assert marked_tables(database) == {FROM_NOTHING}
    assert rows(database, f"select orders from {MARTS}.{FROM_ORDERS}") == [
        (len(GOOD_ORDERS) - 1,)
    ]


def test_a_build_started_by_hand_rebuilds_every_table(tmp_path: Path) -> None:
    database, env = with_tables(tmp_path)
    _ = dbt_build.build(env, by_sensor=True)
    mark_tables(database)

    built = dbt_build.build(env)

    assert built.kept_tables == 0
    assert marked_tables(database) == set()


def test_the_first_build_of_a_day_rebuilds_every_table(tmp_path: Path) -> None:
    database, env = with_tables(tmp_path)
    _ = dbt_build.build(env, by_sensor=True)
    mark_tables(database)
    record = tmp_path / "state/local" / dbt_state.BUILD
    kept = mapping(read_json(record))
    _ = record.write_text(json.dumps({**kept, "day": "2020-01-01"}))

    built = dbt_build.build(env, by_sensor=True)

    assert built.kept_tables == 0
    assert marked_tables(database) == set()


def test_a_dataset_without_a_load_log_rebuilds_its_tables(tmp_path: Path) -> None:
    database, env = with_tables(tmp_path)
    with duckdb.connect(str(database)) as con:
        _ = con.execute("drop table raw_shopify_orders._dlt_loads")
    _ = dbt_build.build(env, by_sensor=True)
    mark_tables(database)

    built = dbt_build.build(env, by_sensor=True)

    assert built.kept_tables == 1
    assert marked_tables(database) == {FROM_NOTHING}
