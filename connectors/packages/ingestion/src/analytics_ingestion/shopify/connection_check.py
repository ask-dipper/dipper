"""The test of a saved Shopify key, for the data someone chose in ``setup``."""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping

from analytics_ingestion.kit.setup_guide import Check, report
from analytics_ingestion.kit.source_job import Reported
from analytics_ingestion.shopify.setup import GUIDE, LATER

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


def _no_answer(error: Exception) -> ValueError:
    return ValueError(f"Shopify didn’t answer. Try again soon. ({error})")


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
        BudgetExhausted,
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
    # Waiting for Shopify can outlast the check as well as its retries.
    unanswered = (RetryableSourceError, BudgetExhausted)
    try:
        limits = ExecutionLimits(max_active_seconds=90)
        shop = Shop(saved_credentials(env), frozenset(), limits, None, sleeper)
        granted = shop.identity.granted
    except unanswered as error:
        raise _no_answer(error) from None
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
    except unanswered as error:
        raise _no_answer(error) from None
    except ShopifyIngestionError as error:
        raise ValueError(f"Shopify refused the test read. {error}") from None
    personal = [Check("Can read customer data", passed=True)] if probes else []
    return report([signed_in, scopes, *personal])
