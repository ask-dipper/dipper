"""The steps to a Shopify key, and the test of a saved one.

Shopify has a person make an app in its Dev Dashboard. The form for a new app
refuses ``read_all_orders``, so orders take a second version of the app.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping

from analytics_ingestion.kit.setup_guide import (
    Check,
    Choice,
    Reading,
    SetupGuide,
    Step,
    Way,
    report,
)
from analytics_ingestion.kit.source_job import Reported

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

# One record with the personal fields a load reads, by the choice that needs it.
PERSONAL = {
    "customers": (
        "query { customers(first: 1) { nodes { id firstName"
        " defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber }"
        " defaultAddress { address1 } } } }"
    ),
    "orders": (
        "query { orders(first: 1) { nodes { id email phone"
        " shippingAddress { firstName address1 } } } }"
    ),
}


def missing_scopes(wanted: frozenset[str], granted: frozenset[str]) -> Check:
    """Whether the installed app has every scope of the ``wanted`` choices."""
    chosen = [choice for choice in GUIDE.choices if choice.id in wanted]
    needed = {scope for choice in chosen for scope in choice.copies["version"]}
    missing = sorted(needed - granted)
    if not missing:
        return Check("Has every permission it needs", passed=True)
    return Check(
        f"Missing permissions: {', '.join(missing)}",
        passed=False,
        fix=(
            "Release a new version of the app with the full list, then approve the"
            " change in your Shopify admin."
        ),
        step="version" if LATER in missing else "app",
    )


def check(
    env: Mapping[str, str],
    settings: Mapping[str, str],
    sleeper: Callable[[float], None] = time.sleep,
) -> Reported:
    """Sign in with the saved key and see that it reads what was chosen. It
    stops at the first thing that fails, since the rest depends on it."""
    from analytics_ingestion.shopify.client import ExecutionLimits
    from analytics_ingestion.shopify.errors import (
        AccessDenied,
        ConfigurationError,
        RetryableSourceError,
        ShopifyIngestionError,
    )
    from analytics_ingestion.shopify.extract import Shop
    from analytics_ingestion.shopify.settings import saved_credentials

    names = (name.strip() for name in settings["choices"].split(","))
    wanted = frozenset(name for name in names if name)
    unknown = wanted - {choice.id for choice in GUIDE.choices}
    if unknown or not wanted:
        raise ValueError("choices must name what to check, such as orders,products")
    try:
        limits = ExecutionLimits(max_active_seconds=90)
        shop = Shop(saved_credentials(env), frozenset(), limits, None, sleeper)
        granted = shop.identity.granted
    except RetryableSourceError as error:
        raise ValueError(f"Shopify didn’t answer. Try again soon. ({error})") from None
    except ConfigurationError as error:
        raise ValueError(str(error)) from None
    except ShopifyIngestionError as error:
        return report([Check("Couldn’t sign in", passed=False, fix=f"{error}.")])
    signed_in = Check("Signed in to your store", passed=True)
    scopes = missing_scopes(wanted, granted)
    if not scopes.passed:
        return report([signed_in, scopes])
    probes = [query for choice, query in PERSONAL.items() if choice in wanted]
    try:
        for query in probes:
            _ = shop.client.query(query, path="personal")
    except AccessDenied:
        denied = Check(
            "Can’t read customer data yet",
            passed=False,
            fix="Request customer data access in the app’s settings, then test again.",
            step="customer",
        )
        return report([signed_in, scopes, denied])
    except ShopifyIngestionError as error:
        raise ValueError(f"Shopify refused the test read. {error}") from None
    personal = [Check("Can read customer data", passed=True)] if probes else []
    return report([signed_in, scopes, *personal])
