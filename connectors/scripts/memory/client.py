"""Write the made-up client that the memory measurement runs.

``sample`` is the sample client as shipped: one source and one model. ``busy``
turns on 17 sources and adds 66 models of its own, about the size of a brand
that uses Dipper every day. Only Shopify orders and the pipes ever load."""

import json
import subprocess
from pathlib import Path

DATED = (
    "shopify_customers shopify_discounts meta_ads_objects meta_ads_insights "
    "meta_ads_breakdowns google_ads ga4 google_search_console klaviyo gorgias "
    "tiktok_ads postscript"
).split()
HOURLY = {
    "shopify_customers",
    "shopify_discounts",
    "meta_ads_objects",
    "meta_ads_insights",
    "google_ads",
    "klaviyo",
    "gorgias",
    "tiktok_ads",
}
# A pipe per size, so one repository serves every measurement.
PIPES = {
    "bench_10k": 10_000,
    "bench_100k": 100_000,
    "bench_100k_b": 100_000,
    "bench_300k": 300_000,
    "bench_1000k": 1_000_000,
}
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
PERSON = (
    "order_name customer_id order_email order_phone billing_address_first_name "
    "billing_address_last_name billing_address_address1 billing_address_city "
    "billing_address_zip shipping_address_first_name shipping_address_last_name "
    "shipping_address_address1 shipping_address_city shipping_address_zip"
).split()
WIDE = ", ".join(f"o.{name}" for name in PERSON)
# Model -> (SQL, columns): joins, a sort in a window, and distinct counts, as
# a client's own models have.
MODELS = {
    "int_bench__line_wide": (
        f"select l.line_item_id, l.order_id, l.line_name, l.title, l.sku, "
        f"l.product_id, l.order_line_quantity as units, "
        f"l.discounted_total_shop_amount as line_total, o.order_date, {WIDE} "
        f"from {LINES} as l inner join {ORDERS} as o using (shop_id, order_id)",
        "line_item_id order_id line_name title sku product_id units line_total "
        "order_date".split()
        + PERSON,
    ),
    "int_bench__line_ranked": (
        "select *, row_number() over (partition by customer_id order by "
        "order_date, order_id, line_item_id) as line_number from "
        "{{ ref('int_bench__line_wide') }}",
        "line_item_id order_id line_name title sku product_id units line_total "
        "order_date".split()
        + [*PERSON, "line_number"],
    ),
    "int_bench__order_wide": (
        f"select o.order_id, o.order_date, o.total_price_shop_amount as total, {WIDE}, "
        "count(l.line_item_id) as line_total, count(distinct l.product_id) as "
        f"products, string_agg(l.title, ', ') as titles from {ORDERS} as o "
        f"left join {LINES} as l using (shop_id, order_id) group by all",
        "order_id order_date total".split()
        + [*PERSON, "line_total", "products", "titles"],
    ),
    "int_bench__customers": (
        "select customer_id, min(order_date) as first_day, max(order_date) as "
        "last_day, count(distinct order_id) as orders, sum(line_total) as revenue "
        "from {{ ref('int_bench__line_ranked') }} group by customer_id",
        "customer_id first_day last_day orders revenue".split(),
    ),
    "int_bench__order_history": (
        "select a.order_id, a.customer_id, a.total, c.first_day, c.orders, "
        "lag(a.order_id) over (partition by a.customer_id order by a.order_date, "
        "a.order_id) as previous from {{ ref('int_bench__order_wide') }} as a "
        "left join {{ ref('int_bench__customers') }} as c using (customer_id)",
        "order_id customer_id total first_day orders previous".split(),
    ),
    "int_bench__product_days": (
        "select product_id, order_date, cast(sum(units) as bigint) as units, count(distinct "
        "customer_id) as shoppers from {{ ref('int_bench__line_wide') }} "
        "group by product_id, order_date",
        "product_id order_date units shoppers".split(),
    ),
}
KEYS = {"int_bench__order_wide": "order_id", "int_bench__line_ranked": "line_item_id"}


def _column(name: str, key: str | None) -> dict[str, object]:
    found: dict[str, object] = {
        "name": name,
        "description": f"Made-up {name}.",
        "config": {"meta": {"pii": False}},
    }
    if name == key:
        found["data_tests"] = ["not_null", "unique"]
    return found


def _models(folder: Path) -> None:
    folder.mkdir(parents=True)
    described: list[dict[str, object]] = []
    models = dict(MODELS)
    for number in range(60):
        models[f"int_bench__report_{number:02d}"] = (
            "{{ config(materialized='view') }} select order_date, count(*) as orders, "
            f"sum(total) as revenue from {{{{ ref('int_bench__order_wide') }}}} "
            f"where products > {number % 3} group by order_date",
            ["order_date", "orders", "revenue"],
        )
    for name, (sql, columns) in models.items():
        (folder / f"{name}.sql").write_text(sql + "\n")
        key = KEYS.get(name)
        meta: dict[str, object] = {"grain": "One row per made-up key."}
        if key:
            meta["key"] = [key]
        else:
            meta["no_unique_key_reason"] = "Measured only."
        described.append(
            {
                "name": name,
                "description": f"Memory measurement model {name}.",
                "config": {"meta": meta},
                "columns": [_column(column, key) for column in columns],
            }
        )
    # JSON is YAML.
    text = json.dumps({"version": 2, "models": described}, indent=1)
    (folder / "_bench__models.yml").write_text(text)


def _busy(root: Path, refresh: str) -> None:
    sources: dict[str, object] = {
        "shopify_orders": {
            "history_start": "2026-01-01",
            "schedule": {"refresh": refresh},
        },
        "shopify_products": {"schedule": {"refresh": "hourly"}},
        "shopify_inventory": {"schedule": {"refresh": "hourly"}},
        "okendo": {"schedule": {"refresh": "daily"}},
        "loop_returns": {
            "shop_id": "gid://shopify/Shop/1",
            "history_start": "2026-01-01",
            "schedule": {"refresh": "hourly"},
        },
    }
    for name in DATED:
        cadence = "hourly" if name in HOURLY else "daily"
        sources[name] = {
            "history_start": "2026-01-01",
            "schedule": {"refresh": cadence},
        }
    config = {
        "version": 1,
        "client": "sample-client",
        "reporting_time_zone": "UTC",
        "warehouse": "ducklake",
        "dbt": {"build_after_loads": False},
        "ducklake": {"time_travel_days": 7},
        "sources": sources,
        "pipes": {name: {"schedule": {"refresh": "daily"}} for name in PIPES},
    }
    (root / "client.yaml").write_text(json.dumps(config, indent=1))
    (root / "pipes").mkdir()
    for name, rows in PIPES.items():
        (root / "pipes" / f"{name}.yaml").write_text(PIPE.format(rows=rows))
    _models(root / "transform/models/intermediate")
    project = root / "transform/dbt_project.yml"
    marts = "    marts:\n"
    layer = (
        "    intermediate:\n      +schema: intermediate\n"
        "      +materialized: table\n      +meta:\n"
        "        schema_description: Models of the memory measurement.\n"
    )
    project.write_text(project.read_text().replace(marts, layer + marts, 1))


def write(root: Path, kind: str, refresh: str = "hourly") -> str:
    """Write and commit the client at ``root``; return its commit."""
    root.mkdir(parents=True)
    archive = subprocess.run(
        ["git", "-C", "examples/sample-client", "archive", "HEAD"],
        check=True,
        stdout=subprocess.PIPE,
    ).stdout
    subprocess.run(["tar", "-x", "-C", str(root)], input=archive, check=True)
    if kind == "busy":
        _busy(root, refresh)
    else:
        config = root / "client.yaml"
        text = config.read_text().replace("loads: true", "loads: false")
        config.write_text(text)
    git = ["git", "-C", str(root)]
    who = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid"]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "add", "."], check=True)
    subprocess.run([*git, *who, "commit", "-qm", "fixture"], check=True)
    head = [*git, "rev-parse", "HEAD"]
    return subprocess.run(
        head, check=True, capture_output=True, text=True
    ).stdout.strip()
