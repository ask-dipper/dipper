"""Explicit runtime configuration, parsed before any source read or write.

Every Shopify source reads the store's credential from
``shopify.json`` in the source settings folder (``ANALYTICS_SOURCE_SECRETS_ROOT``).
Each source is its own kit target, with its own state folder, local raw file
and dataset ``raw_<source>`` (``kit.windowed.pipeline``).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field

from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.settings_file import (
    Field,
    SettingsFile,
    Value,
    text_value,
)
from analytics_ingestion.shopify.errors import ConfigurationError
from analytics_ingestion.shopify.setup import GUIDE

SETTINGS = SettingsFile(
    "shopify",
    ("{shop_domain}",),
    (
        Field(
            "shop_domain",
            "Store domain",
            "The store's myshopify.com domain, such as example.myshopify.com.",
            secret=False,
            pattern=r"[a-z0-9][a-z0-9-]*\.myshopify\.com",
            rule="<shop>.myshopify.com",
        ),
        Field(
            "client_id",
            "Client ID",
            "The client ID of an app made in Shopify's Dev Dashboard and installed"
            " on the store, under the app's Settings.",
            secret=False,
            required=False,
        ),
        Field(
            "client_secret",
            "Client secret",
            "The same app's client secret. Dipper Connectors uses it to renew the"
            " app's 24-hour access token.",
            required=False,
        ),
        Field(
            "access_token",
            "Admin API access token",
            "Only for a custom app made in the Shopify admin before 2026: its Admin"
            " API access token. Leave it out if you enter a client ID and secret.",
            required=False,
            pattern=r".{20,}",
            rule="an Admin API access token",
        ),
    ),
    GUIDE,
)


@dataclass(frozen=True)
class AppCredentials:
    """An app made in the Dev Dashboard, which signs in for its token."""

    client_id: str
    client_secret: str = field(repr=False)


@dataclass(frozen=True)
class ShopifyCredentials:
    shop_domain: str
    # A fixed token, or the app that signs in for one.
    access: str | AppCredentials = field(repr=False)


def _access(values: Mapping[str, Value]) -> str | AppCredentials:
    given = values.keys() & {"access_token", "client_id", "client_secret"}
    if given == {"access_token"}:
        return text_value(values, "access_token")
    if given == {"client_id", "client_secret"}:
        return AppCredentials(
            text_value(values, "client_id"), text_value(values, "client_secret")
        )
    raise ValueError(
        "shopify.json must set either client_id and client_secret, or access_token"
        " alone"
    )


def saved_credentials(env: Mapping[str, str]) -> ShopifyCredentials:
    """The credential in ``shopify.json``, whatever it is to load."""
    try:
        values = SETTINGS.read(env)
        access = _access(values)
    except ValueError as error:
        raise ConfigurationError(str(error)) from None
    return ShopifyCredentials(text_value(values, "shop_domain"), access)


def credentials_from_env(env: Mapping[str, str], source: str) -> ShopifyCredentials:
    """The store's credential, once the environment and destination of
    ``source``, the kit target such as ``shopify_orders``, are checked. Fail
    on missing or inconsistent configuration; never fall back to production."""
    try:
        _ = target(env, source)
    except ValueError as error:
        raise ConfigurationError(str(error)) from None
    return saved_credentials(env)
