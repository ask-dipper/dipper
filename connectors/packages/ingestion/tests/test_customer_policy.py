"""Customer metafield approval and address ID policy."""

from __future__ import annotations

import pytest

from analytics_ingestion.shopify.customer_parse import parse_customer
from analytics_ingestion.shopify.errors import ContractError
from analytics_ingestion.shopify.jsonvalue import JsonObject, objects
from analytics_ingestion.shopify.pipeline import Row
from tests.customer_fakes import address, customer, metafield


def parse(
    node: JsonObject,
    metafields: list[JsonObject] | None = None,
    approved: frozenset[tuple[str, str]] | None = None,
) -> Row:
    groups = frozenset({"addresses", "metafields"})
    addresses = objects(node["addressesV2"], "addresses")
    kwargs = {} if approved is None else {"approved_metafields": approved}
    return parse_customer(
        "shop", node, groups, addresses, metafields or [], [], **kwargs
    )


@pytest.mark.parametrize(
    "bad",
    [
        "gid://shopify/Customer/5",
        "gid://shopify/MailingAddress/abc",
        "gid://shopify/MailingAddress/5?model_name=Other",
        "gid://shopify/MailingAddress/5?model_name=CustomerAddress&x=1",
        "gid://shopify/MailingAddress/5'; DROP TABLE x;--",
    ],
)
def test_bad_address_id_rejected_without_value(bad: str) -> None:
    a = address(5)
    a["id"] = bad
    with pytest.raises(ContractError) as error:
        parse(customer(1, addresses=[a]))
    assert bad not in str(error.value)


def test_approved_pair_is_collected_only_with_namespace_and_key() -> None:
    approved = frozenset({("custom", "loyalty_tier")})
    wanted = metafield(1, "custom", "loyalty_tier")
    others = [metafield(2, "custom", "birthday"), metafield(3, "other", "loyalty_tier")]
    node = customer(1, metafields=[wanted, *others])
    rows = parse(node, [wanted, *others], approved)["metafields"]
    found = objects(rows, "metafields")
    assert [r["metafield_id"] for r in found] == [wanted["id"]]
