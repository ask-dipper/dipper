"""Customers read by update window, every customer's ID, and deleted
customers pruned from raw, against the offline Admin GraphQL fake."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import override

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import Metadata, load
from analytics_ingestion.shopify.customer_model import FIELD_GROUPS
from analytics_ingestion.shopify.customer_source import windowed
from analytics_ingestion.shopify.jsonvalue import JsonObject
from tests.customer_fakes import (
    FakeCustomerShop,
    address,
    contact,
    customer,
    metafield,
)
from tests.duckdb_reads import raw_count, raw_file, source_rows
from tests.no_sleep import no_sleep
from tests.shopify_fakes import at
from tests.source_environment import write_settings

START = at("2026-10-01T00:00:00Z")
END = at("2026-10-01T01:00:00Z")
FIRST = "gid://shopify/Customer/1"
APPROVED = frozenset(
    {("custom", "birthday"), *(("custom", f"k{n}") for n in range(1, 131))}
)


def run(
    root: Path,
    shop: FakeCustomerShop,
    tables: list[str] | None = None,
    window: tuple[datetime, datetime] = (START, END),
    collect_tax_id: bool = True,
) -> Metadata:
    source = windowed(collect_tax_id, APPROVED, transport=shop, sleeper=no_sleep)
    return load(source, write_settings(root), window, tables)


def query(root: Path, sql: str, *args: object) -> list[tuple[object, ...]]:
    return source_rows(root, "shopify_customers", sql, *args)


def ids(root: Path) -> list[tuple[object, ...]]:
    return query(root, "select customer_id from raw_shopify_customers.customers")


def count(root: Path, table: str) -> int:
    return raw_count(
        raw_file(root, "shopify_customers"), f"raw_shopify_customers.{table}"
    )


def test_a_load_keeps_each_profile_with_every_child(tmp_path: Path) -> None:
    shop = FakeCustomerShop(page_size=2)
    shop.add(
        customer(
            1,
            addresses=[address(n) for n in range(11, 36)],
            metafields=[
                *[metafield(n, key=f"k{n}") for n in range(1, 131)],
                metafield(200, namespace="Secret_vault", key="x"),
            ],
            contacts=[contact(5, list(range(1, 61)))],
        )
    )
    shop.add(customer(2, addresses=[]))
    shop.add(customer(3))
    # Updated before the window: listed, not read.
    shop.add(customer(4, updated="2020-01-01T00:00:00Z"))

    report = run(tmp_path, shop)

    assert (
        report["customers_rows"],
        report["customer_ids_rows"],
        report["customer_field_access_rows"],
    ) == (3, 4, len(FIELD_GROUPS) + 1)
    [row] = query(
        tmp_path,
        "select first_name, email_address, is_email_format_valid, sms_marketing_state,"
        " whatsapp_marketing_state, tax_id from raw_shopify_customers.customers"
        " where customer_id = ?",
        FIRST,
    )
    # A missing channel object is never an explicit state.
    assert row == ("Ada", "ada1@example.invalid", True, "SUBSCRIBED", None, "TAX-1")
    assert query(
        tmp_path,
        "select count(*), sum(case when is_default_address then 1 else 0 end)"
        " from raw_shopify_customers.customers__addresses where customer_id = ?",
        FIRST,
    ) == [(25, 1)]
    # Secret-capable metafields never reach the destination.
    assert query(
        tmp_path,
        "select distinct namespace from raw_shopify_customers.customers__metafields",
    ) == [("custom",)]
    assert count(tmp_path, "customers__metafields") == 130
    assert count(tmp_path, "customers__company_contacts") == 60


def test_a_deleted_customer_leaves_raw_with_its_children(tmp_path: Path) -> None:
    shop = FakeCustomerShop(page_size=1)
    shop.add(customer(1, tags=["vip"]))
    shop.add(customer(2, tags=["new"]))
    _ = run(tmp_path, shop)

    del shop.customers[FIRST]
    _ = run(tmp_path, shop, ["customer_ids"])

    assert ids(tmp_path) == [("gid://shopify/Customer/2",)]
    assert query(tmp_path, "select tag from raw_shopify_customers.customers__tags") == [
        ("new",)
    ]
    assert count(tmp_path, "customers__addresses") == 1
    assert count(tmp_path, "customer_ids") == 1


def test_a_customer_deleted_during_the_read_is_left_out(tmp_path: Path) -> None:
    shop = FakeCustomerShop()
    shop.add(customer(1, addresses=[address(n) for n in range(11, 36)]))
    shop.add(customer(2))

    def delete(fake: FakeCustomerShop) -> None:
        _ = fake.customers.pop(FIRST, None)

    shop.on_follow = delete

    _ = run(tmp_path, shop, ["customers"])

    assert ids(tmp_path) == [("gid://shopify/Customer/2",)]


def test_a_contact_deleted_during_the_read_does_not_take_its_customer(
    tmp_path: Path,
) -> None:
    class Shop(FakeCustomerShop):
        @override
        def _roles(self, query: str, variables: JsonObject) -> JsonObject:
            del query, variables
            return {"data": {"node": None}}

    shop = Shop()
    locations = list(range(1, 12))
    shop.add(customer(1, contacts=[contact(1, locations), contact(2, [1])]))

    _ = run(tmp_path, shop, ["customers"])

    assert query(
        tmp_path,
        "select customer_id, company_contact_id"
        " from raw_shopify_customers.customers__company_contacts",
    ) == [(FIRST, "gid://shopify/CompanyContact/2")]


def test_a_denied_group_is_null_and_recorded(tmp_path: Path) -> None:
    shop = FakeCustomerShop()
    shop.denied = {"names", "email"}
    shop.unsupported = {"tax_id", "whatsapp_consent"}
    shop.add(customer(1))

    _ = run(tmp_path, shop)

    assert query(
        tmp_path,
        "select first_name, email_address, phone_number, tax_id"
        " from raw_shopify_customers.customers",
    ) == [(None, None, "+15550100", None)]
    statuses = {
        str(group): str(status)
        for group, status in query(
            tmp_path,
            "select field_group, status"
            " from raw_shopify_customers.customer_field_access",
        )
    }
    assert set(statuses) == {*FIELD_GROUPS, "whatsapp_consent"}
    assert statuses["names"] == "access_denied"
    assert statuses["tax_id"] == "unsupported"
    assert statuses["external_identities"] == "excluded"
    assert statuses["tags"] == "available"


def test_a_contract_break_fails_the_load_without_customer_values(
    tmp_path: Path,
) -> None:
    shop = FakeCustomerShop()
    broken = customer(1)
    broken["defaultAddress"] = {"id": "gid://shopify/MailingAddress/999"}
    shop.add(broken)

    with pytest.raises(PipelineStepFailed, match="Default address") as failure:
        _ = run(tmp_path, shop)

    assert "Lovelace" not in str(failure.value)
    assert "Main St" not in str(failure.value)
