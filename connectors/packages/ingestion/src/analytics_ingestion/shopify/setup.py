"""The steps to a Shopify key. ``connection_check`` tests a saved one.

Shopify has a person make an app in its Dev Dashboard. The form for a new app
refuses ``read_all_orders``, so orders take a second version of the app.
"""

from __future__ import annotations

from analytics_ingestion.kit.setup_guide import (
    Choice,
    Reading,
    SetupGuide,
    Step,
    Way,
)

CHECK_JOB = "shopify_connection_check"
# Refused by the form for a new app, and accepted from its second version on.
LATER = "read_all_orders"
ORDERS = (
    "read_orders",
    LATER,
    "read_locations",
    "read_merchant_managed_fulfillment_orders",
    "read_third_party_fulfillment_orders",
)
INVENTORY = (
    "read_inventory",
    "read_inventory_shipments",
    "read_inventory_transfers",
    "read_locations",
    "read_products",
)


def _copies(*scopes: str) -> dict[str, tuple[str, ...]]:
    """The permissions to paste for a new app, and for its second version."""
    return {"app": tuple(each for each in scopes if each != LATER), "version": scopes}


GUIDE = SetupGuide(
    link_label="Open Shopify’s Dev Dashboard",
    link="https://dev.shopify.com/dashboard",
    choices=(
        Choice(
            "orders",
            "Orders",
            "Sales, refunds and shipping",
            ("shopify_orders",),
            _copies(*ORDERS),
        ),
        Choice(
            "products",
            "Products",
            "Your catalog, variants and prices",
            ("shopify_products",),
            _copies("read_products", "read_publications"),
        ),
        Choice(
            "customers",
            "Customers",
            "Who buys from you, and their contact details",
            ("shopify_customers",),
            _copies("read_customers"),
        ),
        Choice(
            "inventory",
            "Inventory",
            "What’s in stock at each location",
            ("shopify_inventory",),
            _copies(*INVENTORY),
        ),
        Choice(
            "discounts",
            "Discounts",
            "Codes and automatic discounts",
            ("shopify_discounts",),
            _copies("read_discounts", "read_markets"),
        ),
        Choice(
            "reports",
            "Store reports",
            "Sessions, landing pages, costs, past stock and gift cards",
            (
                "shopify_sessions",
                "shopify_landing_pages",
                "shopify_costs",
                "shopify_inventory_history",
                "shopify_gift_cards",
            ),
            _copies("read_reports"),
        ),
    ),
    steps=(
        Step(
            "app",
            "Create the app",
            (
                (
                    "Open the Dev Dashboard and check that it shows the organization"
                    " that owns your store."
                ),
                (
                    "Choose **Create app**, then **Start from Dev Dashboard**. Name it"
                    " Dipper."
                ),
                (
                    "Paste these permissions into **Scopes**. They only let Dipper"
                    " read. {copy}"
                ),
                "Leave everything else as it is and choose **Create app**.",
            ),
        ),
        Step(
            "version",
            "Allow older orders",
            (
                "In your app, open **Versions** and create a new version.",
                "Replace what is in **Scopes** with this longer list. {copy}",
                "Choose **Release**.",
            ),
            about=(
                "Without this, Shopify shares only the last 60 days of orders. It"
                " doesn’t let a new app ask for more until the app exists, so this"
                " takes a second version."
            ),
            choices=("orders",),
        ),
        Step(
            "customer",
            "Allow customer data",
            (
                "In your app, open **Settings**, then **Access requests**.",
                "Next to **Protected customer data access**, choose **Manage**.",
                "Select customer data, and the name, email, phone and address fields.",
                (
                    "Choose **Request access**. If it says **Included by default**,"
                    " you’re already set."
                ),
            ),
            about=(
                "Shopify asks for this because the data you chose can include"
                " people’s names and contact details. It’s approved right away."
            ),
            choices=("orders", "customers", "reports"),
        ),
        Step(
            "install",
            "Install it on your store",
            (
                "On your app’s page, choose **Install app**.",
                "Pick your store, check the permissions and approve them.",
                (
                    "If the app was already installed, approve its new permissions in"
                    " your Shopify admin."
                ),
            ),
        ),
    ),
    ways=(
        Way("a client ID and secret", ("shop_domain", "client_id", "client_secret")),
        Way(
            "an access token from an app made before 2026",
            ("shop_domain", "access_token"),
        ),
    ),
    readings=(
        Reading(
            "shop_domain",
            r"admin\.shopify\.com/store/([a-z0-9][a-z0-9-]*)",
            "{}.myshopify.com",
        ),
        Reading(
            "shop_domain",
            r"^(?:https?://)?([a-z0-9][a-z0-9-]*)\.myshopify\.com(?:/.*)?$",
            "{}.myshopify.com",
        ),
        Reading("shop_domain", r"^([a-z0-9][a-z0-9-]*)$", "{}.myshopify.com"),
    ),
    check=CHECK_JOB,
)
