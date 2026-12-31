"""Write the made-up client that the memory measurement runs.

It is the sample client with 17 sources turned on and 26 models of its own,
about the size of a brand that uses Dipper every day. Only Shopify orders and
the pipes ever load; every other source costs what it costs to have."""

import json
import subprocess
from pathlib import Path

from scenarios import PIPES
from values import Json

HOURLY = [
    *("shopify_orders", "shopify_customers", "shopify_discounts", "loop_returns"),
    *("meta_ads_objects", "meta_ads_insights", "google_ads", "klaviyo"),
    *("gorgias", "tiktok_ads"),
]
DAILY = ["meta_ads_breakdowns", "ga4", "google_search_console", "postscript"]
WITHOUT_HISTORY = ["shopify_products", "shopify_inventory", "okendo"]
REPORTS = 20
PIPE = """hosts: [fixture.myshopify.com]
client:
  base_url: https://fixture.myshopify.com/bench/
  auth: {{type: bearer, token: {{setting: api_token}}}}
  paginator: {{type: json_link, next_url_path: next}}
resource_defaults: {{primary_key: id}}
resources:
  - name: events
    endpoint: {{path: "{rows}", data_selector: data}}
"""
ORDERS = "{{ ref('analytics_toolkit', 'stg_shopify_orders__orders') }}"
LINES = "{{ ref('analytics_toolkit', 'stg_shopify_orders__order_lines') }}"
PERSON = [
    "order_name",
    "customer_id",
    "order_email",
    "order_phone",
    "billing_address_first_name",
    "billing_address_last_name",
    "billing_address_address1",
    "billing_address_city",
    "billing_address_zip",
    "shipping_address_first_name",
    "shipping_address_last_name",
    "shipping_address_address1",
    "shipping_address_city",
    "shipping_address_zip",
]
LINE = [
    "line_item_id",
    "order_id",
    "line_name",
    "title",
    "sku",
    "product_id",
    "units",
    "line_total",
    "order_date",
]
WIDE = ", ".join(f"o.{name}" for name in PERSON)
# Model -> (SQL, columns): what makes a client's own models large, which is wide
# joins, a sort in a window, distinct counts and long strings.
MODELS = {
    "int_bench__line_wide": (
        (
            f"select l.line_item_id, l.order_id, l.line_name, l.title, l.sku, "
            f"l.product_id, l.order_line_quantity as units, "
            f"l.discounted_total_shop_amount as line_total, o.order_date, {WIDE} "
            f"from {LINES} as l inner join {ORDERS} as o using (shop_id, order_id)"
        ),
        [*LINE, *PERSON],
    ),
    "int_bench__line_ranked": (
        (
            "select *, row_number() over (partition by customer_id order by "
            "order_date, order_id, line_item_id) as line_number from "
            "{{ ref('int_bench__line_wide') }}"
        ),
        [*LINE, *PERSON, "line_number"],
    ),
    "int_bench__order_wide": (
        (
            f"select o.order_id, o.order_date, o.total_price_shop_amount as "
            f"total, {WIDE}, count(l.line_item_id) as line_total, "
            "count(distinct l.product_id) as "
            f"products, string_agg(l.title, ', ') as titles from {ORDERS} as o "
            f"left join {LINES} as l using (shop_id, order_id) group by all"
        ),
        ["order_id", "order_date", "total", *PERSON, "line_total", "products"]
        + ["titles"],
    ),
    "int_bench__customers": (
        (
            "select customer_id, min(order_date) as first_day, max(order_date) as "
            "last_day, count(distinct order_id) as orders, sum(line_total) as revenue "
            "from {{ ref('int_bench__line_ranked') }} group by customer_id"
        ),
        ["customer_id", "first_day", "last_day", "orders", "revenue"],
    ),
    "int_bench__order_history": (
        (
            "select a.order_id, a.customer_id, a.total, c.first_day, c.orders, "
            "lag(a.order_id) over (partition by a.customer_id order by a.order_date, "
            "a.order_id) as previous from {{ ref('int_bench__order_wide') }} as a "
            "left join {{ ref('int_bench__customers') }} as c using (customer_id)"
        ),
        ["order_id", "customer_id", "total", "first_day", "orders", "previous"],
    ),
    "int_bench__product_days": (
        (
            "select product_id, order_date, cast(sum(units) as bigint) as units, "
            "count(distinct customer_id) as shoppers from "
            "{{ ref('int_bench__line_wide') }} group by product_id, order_date"
        ),
        ["product_id", "order_date", "units", "shoppers"],
    ),
}
KEYS = {"int_bench__order_wide": "order_id", "int_bench__line_ranked": "line_item_id"}


def _described(name: str, columns: list[str]) -> Json:
    key = KEYS.get(name)
    meta: Json = {"grain": "One row per made-up key."}
    meta |= {"key": [key]} if key else {"no_unique_key_reason": "Measured only."}
    listed: list[Json] = []
    for column in columns:
        entry: Json = {
            "name": column,
            "description": f"Made-up {column}.",
            "config": {"meta": {"pii": False}},
        }
        if column == key:
            entry["data_tests"] = ["not_null", "unique"]
        listed.append(entry)
    return {
        "name": name,
        "description": f"Memory measurement model {name}.",
        "config": {"meta": meta},
        "columns": listed,
    }


def _models(folder: Path) -> None:
    folder.mkdir(parents=True)
    models = dict(MODELS)
    for number in range(REPORTS):
        models[f"int_bench__report_{number:02d}"] = (
            (
                "{{ config(materialized='view') }} select order_date, "
                "count(*) as orders, sum(total) as revenue from "
                "{{ ref('int_bench__order_wide') }} "
                f"where products > {number % 3} group by order_date"
            ),
            ["order_date", "orders", "revenue"],
        )
    for name, (sql, _) in models.items():
        _ = (folder / f"{name}.sql").write_text(sql + "\n")
    described = [_described(name, columns) for name, (_, columns) in models.items()]
    # JSON is YAML.
    text = json.dumps({"version": 2, "models": described}, indent=1)
    _ = (folder / "_bench__models.yml").write_text(text)


def _config() -> Json:
    sources: Json = {
        name: {"schedule": {"refresh": "daily"}} for name in WITHOUT_HISTORY
    }
    for name in [*HOURLY, *DAILY]:
        sources[name] = {
            "history_start": "2026-01-01",
            "schedule": {"refresh": "hourly" if name in HOURLY else "daily"},
        }
    sources["loop_returns"] = {
        "shop_id": "gid://shopify/Shop/1",
        "history_start": "2026-01-01",
        "schedule": {"refresh": "hourly"},
    }
    return {
        "version": 1,
        "client": "sample-client",
        "reporting_time_zone": "UTC",
        "warehouse": "ducklake",
        "dbt": {"build_after_loads": False},
        "ducklake": {"time_travel_days": 7},
        "sources": sources,
        "pipes": {name: {"schedule": {"refresh": "daily"}} for name in PIPES},
    }


def write(root: Path) -> str:
    """Write and commit the client at ``root``; return its commit."""
    root.mkdir(parents=True)
    sample = ["git", "-C", "examples/sample-client", "archive", "HEAD"]
    archive = subprocess.run(sample, check=True, stdout=subprocess.PIPE).stdout
    _ = subprocess.run(["tar", "-x", "-C", str(root)], input=archive, check=True)
    _ = (root / "client.yaml").write_text(json.dumps(_config(), indent=1))
    (root / "pipes").mkdir()
    for name, rows in PIPES.items():
        _ = (root / "pipes" / f"{name}.yaml").write_text(PIPE.format(rows=rows))
    _models(root / "transform/models/intermediate")
    project = root / "transform/dbt_project.yml"
    marts = "    marts:\n"
    layer = (
        "    intermediate:\n      +schema: intermediate\n"
        "      +materialized: table\n      +meta:\n"
        "        schema_description: Models of the memory measurement.\n"
    )
    _ = project.write_text(project.read_text().replace(marts, layer + marts, 1))
    git = ["git", "-C", str(root)]
    who = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid"]
    for args in (["init", "-q"], ["add", "."], [*who, "commit", "-qm", "fixture"]):
        _ = subprocess.run([*git, *args], check=True)
    head = [*git, "rev-parse", "HEAD"]
    return subprocess.run(head, check=True, capture_output=True, text=True).stdout[:40]
