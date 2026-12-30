"""DuckLake storage helpers for the simulation harness."""

from __future__ import annotations

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

import duckdb

STAGING_SCHEMA = "acme_staging"
PIPELINES_SCHEMA = "pipelines"

JsonRow = dict[str, Any]

TABLE_SCHEMAS: dict[str, tuple[str, dict[str, str]]] = {
    "products": (
        f"{STAGING_SCHEMA}.stg_shopify_products__products",
        {
            "product_id": "VARCHAR",
            "sku": "VARCHAR",
            "title": "VARCHAR",
            "product_type": "VARCHAR",
            "unit_price": "DOUBLE",
            "unit_cost": "DOUBLE",
            "reorder_point": "BIGINT",
            "lead_time_days": "BIGINT",
        },
    ),
    "orders": (
        f"{STAGING_SCHEMA}.stg_shopify_orders__orders",
        {
            "order_id": "VARCHAR",
            "order_number": "BIGINT",
            "created_at": "TIMESTAMPTZ",
            "order_date": "DATE",
            "customer_segment": "VARCHAR",
            "channel": "VARCHAR",
            "campaign_id": "VARCHAR",
            "gross_sales": "DOUBLE",
            "discounts": "DOUBLE",
            "net_sales": "DOUBLE",
            "total_cogs": "DOUBLE",
            "units": "BIGINT",
        },
    ),
    "order_lines": (
        f"{STAGING_SCHEMA}.stg_shopify_orders__order_lines",
        {
            "line_id": "VARCHAR",
            "order_id": "VARCHAR",
            "order_date": "DATE",
            "sku": "VARCHAR",
            "quantity": "BIGINT",
            "unit_price": "DOUBLE",
            "discount_amount": "DOUBLE",
            "net_amount": "DOUBLE",
            "stockout_shortfall": "BIGINT",
        },
    ),
    "sale_costs": (
        f"{STAGING_SCHEMA}.stg_shopify_costs__sale_costs",
        {
            "line_id": "VARCHAR",
            "order_id": "VARCHAR",
            "order_date": "DATE",
            "sku": "VARCHAR",
            "quantity": "BIGINT",
            "unit_cost": "DOUBLE",
            "total_cost": "DOUBLE",
        },
    ),
    "inventory_levels": (
        f"{STAGING_SCHEMA}.stg_shopify_inventory__inventory_levels",
        {
            "sku": "VARCHAR",
            "as_of_date": "DATE",
            "on_hand": "BIGINT",
            "reorder_point": "BIGINT",
            "incoming": "BIGINT",
            "in_stock": "BOOLEAN",
        },
    ),
    "inventory_history": (
        f"{STAGING_SCHEMA}.stg_shopify_inventory_history__daily_levels",
        {
            "sku": "VARCHAR",
            "snapshot_date": "DATE",
            "on_hand": "BIGINT",
            "incoming": "BIGINT",
            "received_units": "BIGINT",
            "sold_units": "BIGINT",
            "stockout_units": "BIGINT",
        },
    ),
    "return_headers": (
        f"{STAGING_SCHEMA}.stg_loop_returns__headers",
        {
            "return_id": "VARCHAR",
            "order_id": "VARCHAR",
            "return_date": "DATE",
            "reason": "VARCHAR",
            "refund_amount": "DOUBLE",
        },
    ),
    "return_lines": (
        f"{STAGING_SCHEMA}.stg_loop_returns__return_lines",
        {
            "return_line_id": "VARCHAR",
            "return_id": "VARCHAR",
            "order_id": "VARCHAR",
            "return_date": "DATE",
            "sku": "VARCHAR",
            "quantity": "BIGINT",
            "refund_amount": "DOUBLE",
        },
    ),
    "klaviyo_campaigns": (
        f"{STAGING_SCHEMA}.stg_klaviyo__campaigns",
        {
            "campaign_id": "VARCHAR",
            "name": "VARCHAR",
            "segment": "VARCHAR",
            "send_date": "DATE",
            "audience_size": "BIGINT",
            "featured_sku": "VARCHAR",
        },
    ),
    "klaviyo_campaign_daily": (
        f"{STAGING_SCHEMA}.stg_klaviyo__campaign_daily",
        {
            "campaign_id": "VARCHAR",
            "segment": "VARCHAR",
            "metric_date": "DATE",
            "sends": "BIGINT",
            "opens": "BIGINT",
            "clicks": "BIGINT",
            "unsubscribes": "BIGINT",
            "attributed_orders": "BIGINT",
            "attributed_revenue": "DOUBLE",
        },
    ),
    "coverage": (
        f"{PIPELINES_SCHEMA}.coverage",
        {
            "source": "VARCHAR",
            "complete_until": "TIMESTAMPTZ",
            "recorded_at": "TIMESTAMPTZ",
        },
    ),
}

COVERAGE_SOURCES: tuple[str, ...] = (
    "shopify_orders",
    "shopify_products",
    "shopify_costs",
    "shopify_inventory",
    "shopify_inventory_history",
    "loop_returns",
    "klaviyo_campaigns",
)


def open_lake(folder: Path, *, read_only: bool = False) -> duckdb.DuckDBPyConnection:
    """Open the simulation DuckLake, creating catalog/data folders when writable."""
    data = folder / "data"
    if not read_only:
        folder.mkdir(parents=True, exist_ok=True)
        data.mkdir(parents=True, exist_ok=True)
    conn = duckdb.connect()
    conn.sql("load ducklake")
    mode = ", read_only" if read_only else ""
    conn.sql(f"attach 'ducklake:{folder / 'catalog.duckdb'}' as lake (data_path '{data}'{mode})")
    conn.sql("use lake")
    return conn


def ensure_tables(conn: duckdb.DuckDBPyConnection) -> None:
    """Create staging and coverage schemas and empty tables if missing."""
    conn.execute(f"create schema if not exists {STAGING_SCHEMA}")
    conn.execute(f"create schema if not exists {PIPELINES_SCHEMA}")
    for relation, columns in TABLE_SCHEMAS.values():
        col_ddl = ", ".join(f"{name} {dtype}" for name, dtype in columns.items())
        conn.execute(f"create table if not exists {relation} ({col_ddl})")


def _write_jsonl(path: Path, rows: list[JsonRow]) -> None:
    with path.open("w", encoding="utf8") as handle:
        for row in rows:
            handle.write(f"{json.dumps(row)}\n")


def append_rows(conn: duckdb.DuckDBPyConnection, table_key: str, rows: list[JsonRow]) -> None:
    """Append rows to a DuckLake table via typed read_json."""
    if not rows:
        return
    relation, columns = TABLE_SCHEMAS[table_key]
    with TemporaryDirectory() as temp:
        file_path = Path(temp) / f"{table_key}.jsonl"
        _write_jsonl(file_path, rows)
        conn.execute(
            f"insert into {relation} select * from read_json(?, columns = ?)",
            [str(file_path), columns],
        )


def replace_rows(conn: duckdb.DuckDBPyConnection, table_key: str, rows: list[JsonRow]) -> None:
    """Replace all rows in a snapshot table."""
    relation, columns = TABLE_SCHEMAS[table_key]
    conn.execute(f"delete from {relation}")
    if not rows:
        return
    with TemporaryDirectory() as temp:
        file_path = Path(temp) / f"{table_key}.jsonl"
        _write_jsonl(file_path, rows)
        conn.execute(
            f"insert into {relation} select * from read_json(?, columns = ?)",
            [str(file_path), columns],
        )
