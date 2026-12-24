"""Shopify connector source declarations for client.yaml."""

from dataclasses import dataclass
from datetime import date
from typing import cast

from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, Rules
from analytics_client_config.schema import (
    Schema,
    day_schema,
    object_schema,
    schedule_schema,
    text_schema,
)
from analytics_client_config.sources import (
    SAMPLE_WINDOW,
    SourceDeclaration,
    refreshed_source,
    report_source,
    windowed_source,
)

CONNECTOR = "shopify"


@dataclass(frozen=True)
class ShopifyCustomers:
    # The first day of customer updates, in the reporting time zone.
    history_start: date
    schedule: Refresh | None
    collect_tax_id: bool
    # Exact (namespace, key) pairs; empty collects no metafield values.
    approved_metafields: frozenset[tuple[str, str]]


_METAFIELD: Schema = {
    "type": "object",
    "additionalProperties": False,
    "required": ["namespace", "key"],
    "properties": {
        "namespace": text_schema(r"^[^*]+$", "The metafield's exact namespace."),
        "key": text_schema(r"^[^*]+$", "The metafield's exact key."),
    },
}


def _metafields(reader: Reader) -> frozenset[tuple[str, str]]:
    value = reader.raw("approved_metafields")
    if value is None:
        return frozenset()
    if not isinstance(value, list):
        raise reader.error("must be a list", "approved_metafields")
    pairs: set[tuple[str, str]] = set()
    for index, item in enumerate(cast(list[object], value)):
        path = ".".join(filter(None, (reader.path, "approved_metafields")))
        entry = Reader(reader.origin, f"{path}[{index}]", item)
        entry.only("namespace", "key")
        namespace, key = entry.text("namespace"), entry.text("key")
        if "*" in namespace or "*" in key:
            raise entry.error("must name one exact metafield, without wildcards")
        pairs.add((namespace, key))
    return frozenset(pairs)


def _parse_customers(source: Reader, rules: Rules) -> ShopifyCustomers:
    source.only("history_start", "schedule", "collect_tax_id", "approved_metafields")
    return ShopifyCustomers(
        source.day("history_start"),
        rules.schedule(source),
        source.boolean("collect_tax_id", False),
        _metafields(source),
    )


def _customers_schema(rules: Rules) -> Schema:
    return object_schema(
        {
            "history_start": day_schema(
                "The first day of customer updates, in the reporting time zone."
            ),
            "schedule": schedule_schema(rules),
            "collect_tax_id": {"type": "boolean", "description": "Load tax IDs."},
            "approved_metafields": {
                "type": "array",
                "items": _METAFIELD,
                "description": "Exact metafields to load.",
            },
        },
        ("history_start",),
        empty=False,
    )


# A refresh faster than daily reads only the orders changed since the last one.
# Every order's ID is weekly.
ORDERS = windowed_source(
    "shopify_orders",
    "sub_hourly",
    "The first day of order updates, in the reporting time zone.",
    connector=CONNECTOR,
    history_trim=True,
    weekly_audit=True,
)
CUSTOMERS = SourceDeclaration(
    name="shopify_customers",
    connector=CONNECTOR,
    # An hourly refresh reads only customers changed since the last one, each
    # with its addresses and metafields. Every customer's ID is weekly.
    lane="hourly",
    parse=_parse_customers,
    schema=_customers_schema,
    windowed=True,
    weekly_audit=True,
    sample=SAMPLE_WINDOW,
)
# Every run reads the whole catalog.
PRODUCTS = refreshed_source("shopify_products", "hourly", connector=CONNECTOR)
# Every run reads every location's inventory levels.
INVENTORY = refreshed_source("shopify_inventory", "hourly", connector=CONNECTOR)
# An hourly refresh reads only discounts changed since the last one. Their
# codes, thousands for a bulk discount, wait for the daily audit.
DISCOUNTS = windowed_source(
    "shopify_discounts",
    "hourly",
    "The first day of discount updates, in the reporting time zone.",
    connector=CONNECTOR,
    weekly_audit=True,
)
# Every report below spends the shop's one ShopifyQL budget, whose size Shopify
# does not publish, and a refresh faster than daily reads only today.
# Shopify fills in an hour's sessions through the hour (ADR 0104).
SESSIONS = report_source(
    "shopify_sessions", "quarter_hourly", connector=CONNECTOR, history_trim=True
)
# Landing pages are daily rows.
LANDING_PAGES = report_source(
    "shopify_landing_pages", "daily", connector=CONNECTOR, history_trim=True
)
# A page or two of sales a day.
COSTS = report_source("shopify_costs", "hourly", connector=CONNECTOR)
# A few total rows a day, as for store credit summaries and subscriptions.
GIFT_CARDS = report_source("shopify_gift_cards", "daily", connector=CONNECTOR)
STORE_CREDIT_SUMMARIES = report_source(
    "shopify_store_credit_summaries", "daily", connector=CONNECTOR
)
# A page of transactions a day.
STORE_CREDIT_TRANSACTIONS = report_source(
    "shopify_store_credit_transactions", "hourly", connector=CONNECTOR
)
SUBSCRIPTIONS = report_source("shopify_subscriptions", "daily", connector=CONNECTOR)
# A few pages of item stock per location a day.
INVENTORY_HISTORY = report_source(
    "shopify_inventory_history", "hourly", connector=CONNECTOR, history_trim=True
)


SOURCES: tuple[SourceDeclaration[object], ...] = (
    ORDERS,
    CUSTOMERS,
    PRODUCTS,
    INVENTORY,
    DISCOUNTS,
    SESSIONS,
    LANDING_PAGES,
    COSTS,
    GIFT_CARDS,
    STORE_CREDIT_SUMMARIES,
    STORE_CREDIT_TRANSACTIONS,
    SUBSCRIPTIONS,
    INVENTORY_HISTORY,
)
