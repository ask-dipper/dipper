"""Signing in to Shopify with an app's client ID and secret, offline."""

from __future__ import annotations

import json
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs

import pytest

from analytics_ingestion.shopify.app_token import AppToken
from analytics_ingestion.shopify.client import (
    Budget,
    ExecutionLimits,
    HttpResponse,
    ShopifyClient,
)
from analytics_ingestion.shopify.errors import ConfigurationError, SourceError
from analytics_ingestion.shopify.extract import Shop
from analytics_ingestion.shopify.queries import API_VERSION
from analytics_ingestion.shopify.settings import AppCredentials, credentials_from_env
from tests.no_sleep import no_sleep

DOMAIN = "fixture.myshopify.com"
APP = AppCredentials("fixture-id", "fixture&secret")
DAY = 86_399
QUERY = "query { shop { id } }"


class Shopify:
    """Issues numbered tokens and records the token each query carries."""

    def __init__(self, lifetime: object = DAY, statuses: tuple[int, ...] = ()) -> None:
        self.lifetime = lifetime
        self.statuses = list(statuses)
        self.sign_ins: list[dict[str, list[str]]] = []
        self.tokens: list[str] = []

    def post(
        self, url: str, body: bytes, headers: Mapping[str, str], timeout: float
    ) -> HttpResponse:
        del timeout
        if url == f"https://{DOMAIN}/admin/oauth/access_token":
            assert "X-Shopify-Access-Token" not in headers
            assert headers["Content-Type"] == "application/x-www-form-urlencoded"
            self.sign_ins.append(parse_qs(body.decode()))
            if self.statuses:
                return HttpResponse(self.statuses.pop(0), None, None, b"")
            token = {
                "access_token": f"token-{len(self.sign_ins)}",
                "expires_in": self.lifetime,
            }
            return HttpResponse(200, None, None, json.dumps(token).encode())
        self.tokens.append(headers["X-Shopify-Access-Token"])
        return HttpResponse(200, API_VERSION, None, b'{"data": {}}')


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def client(shopify: Shopify, clock: Clock) -> ShopifyClient:
    limits = ExecutionLimits(max_active_seconds=10 * DAY)
    budget = Budget(limits, clock=clock, sleeper=no_sleep)
    return ShopifyClient(
        DOMAIN, AppToken(DOMAIN, APP, budget, shopify), budget, shopify
    )


def test_one_token_serves_queries_until_shortly_before_it_expires() -> None:
    shopify, clock = Shopify(), Clock()
    reader = client(shopify, clock)
    for now in (0.0, DAY - 301.0, DAY - 300.0):
        clock.now = now
        reader.query(QUERY)
    assert shopify.tokens == ["token-1", "token-1", "token-2"]
    assert shopify.sign_ins[0] == {
        "grant_type": ["client_credentials"],
        "client_id": ["fixture-id"],
        "client_secret": ["fixture&secret"],
    }


def test_a_token_with_little_time_left_still_serves_half_of_it() -> None:
    shopify, clock = Shopify(lifetime=60), Clock()
    reader = client(shopify, clock)
    for now in (0.0, 29.0, 30.0):
        clock.now = now
        reader.query(QUERY)
    assert shopify.tokens == ["token-1", "token-1", "token-2"]


def test_concurrent_readers_share_one_sign_in() -> None:
    shopify = Shopify()
    reader = client(shopify, Clock())
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(reader.query, [QUERY] * 24))
    assert len(shopify.sign_ins) == 1
    assert set(shopify.tokens) == {"token-1"}


def test_a_brief_outage_of_the_sign_in_is_retried() -> None:
    shopify = Shopify(statuses=(503, 429))
    client(shopify, Clock()).query(QUERY)
    assert len(shopify.sign_ins) == 3
    assert shopify.tokens == ["token-3"]


@pytest.mark.parametrize("status", [302, 400, 401, 403, 404])
def test_a_refused_sign_in_fails_at_once_without_the_secret(status: int) -> None:
    shopify = Shopify(statuses=(status,))
    with pytest.raises(SourceError, match=f"HTTP {status}.*installed") as failure:
        client(shopify, Clock()).query(QUERY)
    assert len(shopify.sign_ins) == 1
    assert not shopify.tokens
    assert "secret" not in str(failure.value).replace("ID and secret", "")
    assert APP.client_secret not in repr(APP)


@pytest.mark.parametrize("lifetime", [None, 0, "86399", True])
def test_a_token_without_a_lifetime_is_refused(lifetime: object) -> None:
    with pytest.raises(SourceError, match="lifetime"):
        client(Shopify(lifetime=lifetime), Clock()).query(QUERY)


def test_a_source_signs_in_with_the_settings_file(tmp_path: Path) -> None:
    (tmp_path / "shopify.json").write_text(
        json.dumps(
            {
                "shop_domain": DOMAIN,
                "client_id": APP.client_id,
                "client_secret": APP.client_secret,
            }
        )
    )
    env = {
        "ANALYTICS_SOURCE_SECRETS_ROOT": str(tmp_path),
        "ANALYTICS_INGESTION_STATE_ROOT": str(tmp_path),
        "ANALYTICS_ENVIRONMENT": "local",
    }
    credentials = credentials_from_env(env, "shopify_orders")
    shopify = Shopify()
    Shop(credentials, frozenset(), ExecutionLimits(), shopify, no_sleep).client.query(
        QUERY
    )
    assert shopify.tokens == ["token-1"]


@pytest.mark.parametrize(
    "keys",
    [
        {},
        {"client_id": "fixture-id"},
        {"client_secret": "fixture-secret"},
        {"access_token": "x" * 32, "client_id": "id", "client_secret": "secret"},
    ],
)
def test_the_settings_file_holds_one_way_to_sign_in(
    tmp_path: Path, keys: dict[str, str]
) -> None:
    (tmp_path / "shopify.json").write_text(
        json.dumps({"shop_domain": "example.myshopify.com", **keys})
    )
    env = {
        "ANALYTICS_SOURCE_SECRETS_ROOT": str(tmp_path),
        "ANALYTICS_INGESTION_STATE_ROOT": str(tmp_path),
        "ANALYTICS_ENVIRONMENT": "local",
    }
    with pytest.raises(ConfigurationError, match="either client_id"):
        credentials_from_env(env, "shopify_orders")
