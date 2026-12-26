"""Share a table with loads on the disposable S3 fixture, never a provider.

dbt and loads pin different DuckDB versions, so each must read what the other wrote."""

import os
import sys

import duckdb

from analytics_transformations.client_dbt import dbt_env
from analytics_transformations.ducklake_storage import Plugin


def attach(conn: duckdb.DuckDBPyConnection) -> None:
    Plugin("ducklake_storage", {}).configure_connection(conn)
    # Match the profile: libpq reads PGPASSWORD, not a password in SQL.
    _ = conn.execute(
        "ATTACH 'ducklake:postgres:host=postgres dbname=ducklake user=ducklake' "
        "AS lake (METADATA_SCHEMA 'lake')"
    )


def create() -> None:
    with duckdb.connect() as conn:
        attach(conn)
        orders = conn.execute(
            "SELECT count(DISTINCT (shop_id, order_id)) "
            "FROM lake.raw_shopify_orders.orders"
        ).fetchone()
        assert orders == (2002,)
        # A data file whose rows the ingestion container then changes.
        _ = conn.execute(
            "CREATE TABLE lake.main.cache_probe AS SELECT i FROM range(16384) t(i)"
        )


def verify() -> None:
    with duckdb.connect() as conn:
        attach(conn)
        actual = conn.execute(
            "SELECT i FROM lake.main.cache_probe ORDER BY i"
        ).fetchall()
        assert actual == [(i,) for i in (*range(1, 16384, 2), *range(16384, 24576))]


if __name__ == "__main__":
    os.environ.update(dbt_env(os.environ))
    assert os.environ["DBT_ENV_SECRET_DUCKLAKE_ENDPOINT"] == "http://object-store:9000"
    {"create": create, "verify": verify}[sys.argv[1]]()
