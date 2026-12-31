"""What the tests of builds that read the last successful build share: the
models they read, projects to build, and marks a rebuilt relation loses."""

from pathlib import Path

import duckdb
import pytest

from analytics_transformations import dbt_state
from analytics_transformations.defs import dbt_build
from tests.client_repository import commit_file, kept_env, toolkit_repository
from tests.model_build import rows
from tests.shopify_order_fixtures import (
    GOOD_LINES,
    GOOD_ORDERS,
    fill_raw,
    order_row,
    write_raw,
)

# Two views no unit test tests; the first reads raw orders.
ORDERS = "stg_shopify_orders__order_attribution"
TAGS = "stg_shopify_orders__order_tags"
# A view a unit test tests, which every build re-creates.
TESTED = "stg_shopify_orders__orders"
STAGING = "local_staging"
MARKER = "left in place"
# Tables a build the sensor starts may leave in place (ADR 0086): one reads
# raw orders through staging, the other reads no raw dataset.
FROM_ORDERS, FROM_NOTHING = "orders_counted", "constant"
MARTS = "local_marts"


def one_day(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every build reads the same reporting date unless a test moves it, so
    none depends on when it runs."""

    def today(_: object) -> str:
        return "2026-07-04"

    for module in (dbt_build, dbt_state):
        monkeypatch.setattr(module, "today", today)


def mark_views(database: Path, *views: str) -> None:
    """Comment each view, so a view that is re-created loses the comment."""
    with duckdb.connect(str(database)) as con:
        for view in views:
            _ = con.execute(f"comment on view {STAGING}.{view} is '{MARKER}'")


def marked_views(database: Path) -> set[str]:
    found = rows(
        database,
        "select view_name from duckdb_views() "
        f"where schema_name = '{STAGING}' and comment = '{MARKER}'",
    )
    return {str(name) for (name,) in found}


def add_order(database: Path) -> None:
    orders = [*GOOD_ORDERS, order_row("1005", "2026-07-03 12:00:00+00")]
    with duckdb.connect(str(database)) as con:
        fill_raw(con, orders, GOOD_LINES, [], [])


def with_tables(tmp_path: Path) -> tuple[Path, dict[str, str]]:
    """A database with loaded raw orders and a project with both tables."""
    repo = toolkit_repository(tmp_path)
    config = "{{ config(schema='marts', materialized='table') }}\n"
    counted = f"select count(*) as orders from {{{{ ref('{TESTED}') }}}}\n"
    _ = commit_file(repo, f"transform/models/{FROM_ORDERS}.sql", config + counted)
    _ = commit_file(
        repo, f"transform/models/{FROM_NOTHING}.sql", config + "select 1 as id\n"
    )
    database = tmp_path / "warehouse.duckdb"
    write_raw(database, GOOD_ORDERS, GOOD_LINES)
    with duckdb.connect(str(database)) as con:
        _ = con.execute(
            "create table raw_shopify_orders._dlt_loads "
            "(load_id varchar, schema_name varchar, status bigint)"
        )
    load(database, "1")
    return database, kept_env(tmp_path, repo)


def load(database: Path, load_id: str) -> None:
    """Record a finished load of raw orders, as dlt does."""
    with duckdb.connect(str(database)) as con:
        _ = con.execute(
            "insert into raw_shopify_orders._dlt_loads values (?, 'orders', 0)",
            [load_id],
        )


def mark_tables(database: Path) -> None:
    """Comment each table, so a table that is rebuilt loses the comment."""
    with duckdb.connect(str(database)) as con:
        for table in (FROM_ORDERS, FROM_NOTHING):
            _ = con.execute(f"comment on table {MARTS}.{table} is '{MARKER}'")


def marked_tables(database: Path) -> set[str]:
    found = rows(
        database,
        "select table_name from duckdb_tables() "
        f"where schema_name = '{MARTS}' and comment = '{MARKER}'",
    )
    return {str(name) for (name,) in found}
