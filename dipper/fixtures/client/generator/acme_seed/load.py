"""Seed Acme's DuckDB warehouse with connector staging and coverage tables."""

import json
import sys
from collections import Counter
from contextlib import ExitStack
from datetime import UTC, date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, TextIO, TypedDict

import duckdb
from pydantic import TypeAdapter

from acme_seed.ads_google import google_daily_rows, google_object_rows
from acme_seed.ads_meta import meta_daily_rows, meta_object_rows
from acme_seed.ads_tiktok import tiktok_daily_rows, tiktok_object_rows
from acme_seed.landing_pages import acme_landing_pages
from acme_seed.loop_returns import loop_return_rows
from acme_seed.orders import order_rows
from acme_seed.plans import OrderPlan, day_plans
from acme_seed.rows import ZONE, days
from acme_seed.sessions import acme_sessions
from acme_seed.shopify_extra import (
    catalog_extra_rows,
    customer_rows,
    discount_rows,
    inventory_rows,
)

if TYPE_CHECKING:
    from acme_seed.rows import JsonObject, StagedRow

FIRST_DAY = date(2024, 11, 1)
STAGING = "acme_staging"
SOURCES = (
    "shopify_orders",
    "shopify_products",
    "shopify_costs",
    "shopify_sessions",
    "shopify_landing_pages",
    "shopify_customers",
    "shopify_discounts",
    "shopify_inventory",
    "shopify_inventory_history",
    "loop_returns",
    "google_ads",
    "meta_ads_objects",
    "meta_ads_insights",
    "meta_ads_breakdowns",
    "tiktok_ads",
)


class Column(TypedDict):
    """One column in the staging contract."""

    name: str
    type: str


class Contract(TypedDict):
    """The subset of Dipper Connectors' contract used by the demo."""

    toolkit_version: str
    staging: dict[str, list[Column]]
    coverage: list[Column]


def _collect_plans_and_daily(now: datetime) -> tuple[list[OrderPlan], list[StagedRow]]:
    all_plans: list[OrderPlan] = []
    rows: list[StagedRow] = []
    for day in days(FIRST_DAY, now.astimezone(ZONE).date()):
        web_orders: Counter[datetime] = Counter()
        for plan in day_plans(day):
            all_plans.append(plan)
            if plan.created <= now:
                rows.extend(order_rows(plan, now))
                if plan.channel == "web":
                    web_orders[plan.created.replace(minute=0, second=0)] += 1
        session_rows = acme_sessions(day, now, web_orders=web_orders)
        rows.extend(("stg_shopify_sessions__sessions", row) for row in session_rows)
        rows.extend(
            ("stg_shopify_landing_pages__landing_pages", row)
            for row in acme_landing_pages(day, now, sessions_rows=session_rows)
        )
    return all_plans, rows


def _rows(now: datetime) -> list[StagedRow]:
    today = now.astimezone(ZONE).date()
    all_plans, rows = _collect_plans_and_daily(now)
    rows.extend(catalog_extra_rows(now))
    rows.extend(discount_rows(now))
    rows.extend(customer_rows(all_plans))
    rows.extend(inventory_rows(now, all_plans))
    rows.extend(loop_return_rows(all_plans, now))
    rows.extend(google_object_rows())
    rows.extend(google_daily_rows(FIRST_DAY, today))
    rows.extend(meta_object_rows(now))
    rows.extend(meta_daily_rows(FIRST_DAY, today))
    rows.extend(tiktok_object_rows(now))
    rows.extend(tiktok_daily_rows(FIRST_DAY, today))
    at = now.astimezone(UTC).isoformat()
    rows.extend(
        ("coverage", {"source": source, "complete_until": at, "recorded_at": at})
        for source in SOURCES
    )
    return rows


def open_warehouse(folder: Path, *, read_only: bool = False) -> duckdb.DuckDBPyConnection:
    """Open Acme's warehouse file as the database ``lake``, creating it on write."""
    if not read_only:
        folder.mkdir(parents=True, exist_ok=True)
    conn = duckdb.connect()
    mode = " (read_only)" if read_only else ""
    conn.sql(f"attach '{folder / 'warehouse.duckdb'}' as lake{mode}")
    conn.sql("use lake")
    return conn


def _relations() -> dict[str, list[Column]]:
    contract = Path(__file__).resolve().parents[1] / "staging-contract.json"
    tables = TypeAdapter(Contract).validate_json(contract.read_bytes())
    return {**tables["staging"], "coverage": tables["coverage"]}


def _write_files(folder: Path, relations: dict[str, list[Column]], now: datetime) -> None:
    allowed = {name: {column["name"] for column in columns} for name, columns in relations.items()}
    with ExitStack() as stack:
        files: dict[str, TextIO] = {
            name: stack.enter_context((folder / name).open("w", encoding="utf8"))
            for name in relations
        }
        for name, row in _rows(now):
            extra = row.keys() - allowed[name]
            if extra:
                msg = f"{name} has fields outside the staging contract: {', '.join(sorted(extra))}"
                raise ValueError(msg)
            _ = files[name].write(f"{json.dumps(row)}\n")


def _replace(conn: duckdb.DuckDBPyConnection, name: str, columns: list[Column], path: Path) -> None:
    if not name.isidentifier():
        msg = f"Invalid staging table name: {name}"
        raise ValueError(msg)
    schema = "pipelines" if name == "coverage" else STAGING
    fields: JsonObject = {column["name"]: column["type"] for column in columns}
    relation = f"{schema}.{name}"
    _ = conn.execute(f"drop table if exists {relation}")
    conn.sql("select * from read_json(?, columns = ?)", params=[str(path), fields]).create(relation)


def seed(folder: Path, now: datetime) -> None:
    """Replace the synthetic staging and coverage tables."""
    relations = _relations()
    folder.mkdir(parents=True, exist_ok=True)
    # A new file, so a Cube that is running keeps reading the whole old one until it restarts.
    (folder / "warehouse.duckdb").unlink(missing_ok=True)
    with TemporaryDirectory() as temp, open_warehouse(folder) as conn:
        scratch = Path(temp)
        _write_files(scratch, relations, now)
        _ = conn.execute(f"create schema if not exists {STAGING}")
        _ = conn.execute("create schema if not exists pipelines")
        for name, columns in relations.items():
            _replace(conn, name, columns, scratch / name)


def _main() -> None:
    folder = Path(sys.argv[1]).expanduser()
    seed(folder, datetime.now(UTC))


if __name__ == "__main__":
    _main()
