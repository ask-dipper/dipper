"""The steps to a Shopify key agree with the loads, and testing one says what
to fix."""

import json
from collections.abc import Mapping
from pathlib import Path

import pytest

from analytics_ingestion.registry import default_registry
from analytics_ingestion.shopify import (
    customer_source,
    discount_source,
    extract,
    inventory_source,
    product_source,
    report_source,
)
from analytics_ingestion.shopify.client import HttpResponse
from analytics_ingestion.shopify.connection_check import check
from analytics_ingestion.shopify.jsonvalue import load_object
from analytics_ingestion.shopify.queries import API_VERSION
from analytics_ingestion.shopify.setup import GUIDE, LATER
from tests.no_sleep import no_sleep
from tests.source_environment import write_settings

DOMAIN = "fixture.myshopify.com"
ALL = frozenset(scope for each in GUIDE.choices for scope in each.copies["version"])


class Shopify:
    """A store whose app has ``scopes``, and may read personal data or not."""

    def __init__(
        self,
        scopes: frozenset[str] = ALL,
        sign_in: int = 200,
        personal: bool = True,
        down: str = "",
    ) -> None:
        # A request whose address or query holds ``down`` gets no answer in time.
        self.down = down
        self.scopes, self.sign_in, self.personal = scopes, sign_in, personal
        self.queries: list[str] = []

    def post(
        self, url: str, body: bytes, headers: Mapping[str, str], timeout: float
    ) -> HttpResponse:
        del headers, timeout
        if self.down and self.down in url + body.decode():
            return HttpResponse(503, None, "120", b"")
        if url.endswith("/oauth/access_token"):
            token = {"access_token": "token", "expires_in": 86_399}
            return HttpResponse(self.sign_in, None, None, json.dumps(token).encode())
        query = str(load_object(body, "request")["query"])
        self.queries.append(query)
        answer: dict[str, object] = {"data": {}}
        if "currentAppInstallation" in query:
            handles = [{"handle": scope} for scope in sorted(self.scopes)]
            answer["data"] = {
                "shop": {"id": "gid://shopify/Shop/1", "myshopifyDomain": DOMAIN},
                "currentAppInstallation": {"accessScopes": handles},
            }
        elif not self.personal:
            answer = {"errors": [{"extensions": {"code": "ACCESS_DENIED"}}]}
        return HttpResponse(200, API_VERSION, None, json.dumps(answer).encode())


def found(
    shopify: Shopify, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, choices: str
) -> list[dict[str, object]]:
    monkeypatch.setattr(
        "analytics_ingestion.shopify.extract.UrllibTransport", lambda: shopify
    )
    key = {"shop_domain": DOMAIN, "client_id": "id", "client_secret": "secret"}
    env = write_settings(tmp_path, {"shopify": key})
    checks = check(env, {"choices": choices}, no_sleep)["checks"]
    assert isinstance(checks, list)
    return checks


def test_each_choice_asks_for_every_scope_its_loads_require() -> None:
    required = {
        "orders": extract.REQUIRED_SCOPES,
        "products": product_source.REQUIRED_SCOPES,
        "customers": customer_source.REQUIRED_SCOPES,
        "inventory": inventory_source.REQUIRED_SCOPES,
        "discounts": discount_source.REQUIRED_SCOPES,
        "reports": report_source.REQUIRED_SCOPES,
    }
    for choice in GUIDE.choices:
        assert required.pop(choice.id) <= set(choice.copies["version"])
        assert set(choice.copies["version"]) - set(choice.copies["app"]) <= {LATER}
        assert set(choice.sources) <= default_registry().declarations.keys()
    assert not required


def test_a_key_that_can_read_what_was_chosen_passes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    shopify = Shopify()
    checks = found(shopify, monkeypatch, tmp_path, "orders, products")
    assert [each["label"] for each in checks] == [
        "Signed in to your store",
        "Has every permission it needs",
        "Can read customer data",
    ]
    assert {each["state"] for each in checks} == {"passed"}
    # Only the data that was chosen is read, and no more than one of each.
    [probe] = shopify.queries[1:]
    assert "orders(first: 1)" in probe


@pytest.mark.parametrize(
    ("shopify", "failure"),
    [
        (Shopify(sign_in=400), ("Couldn’t sign in", "")),
        (Shopify(ALL - {LATER}), (f"Missing permissions: {LATER}", "version")),
        (
            Shopify(ALL - {"read_locations"}),
            ("Missing permissions: read_locations", "app"),
        ),
        (Shopify(personal=False), ("Can’t read customer data yet", "customer")),
    ],
)
def test_a_key_that_falls_short_says_which_step_fixes_it(
    shopify: Shopify,
    failure: tuple[str, str],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    last = found(shopify, monkeypatch, tmp_path, "orders")[-1]
    assert (last["label"], last["step"]) == failure
    assert last["state"] == "failed"
    assert last["fix"]


@pytest.mark.parametrize(
    "shopify",
    [
        Shopify(sign_in=503),
        Shopify(down="access_token"),
        Shopify(down="accessScopes"),
        Shopify(down="orders(first: 1)"),
    ],
)
def test_a_store_that_does_not_answer_is_not_a_wrong_key(
    shopify: Shopify, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with pytest.raises(ValueError, match="didn’t answer"):
        _ = found(shopify, monkeypatch, tmp_path, "orders")


def test_only_known_choices_are_checked(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    for choices in ("", "orders,payroll"):
        with pytest.raises(ValueError, match="choices must name"):
            _ = found(Shopify(), monkeypatch, tmp_path, choices)
