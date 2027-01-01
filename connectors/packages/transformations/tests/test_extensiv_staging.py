"""Extensiv comes through staging renamed and keyed. The loader already types
every column and converts Extensiv's facility-local times to UTC; staging
names order and receiver statuses and joins lines and packages to their
parent's ID. Each Extensiv account is a named connection that loads
raw_extensiv_<name> (ADR 0067); staging reads every enabled one and names it
in the connection column."""

from datetime import datetime
from decimal import Decimal
from pathlib import Path

import duckdb
import pytest

from tests.extensiv_fixtures import raw_tables
from tests.model_build import Staging, build_models, rows

MODELS = (
    "orders",
    "order_items",
    "order_billing_charges",
    "packages",
    "receivers",
    "receiver_items",
    "stock",
)

# Real dbt project nodes these tests execute (ADR 0026).
pytestmark = pytest.mark.dbt(*(f"+stg_extensiv__{model}" for model in MODELS))

# Connection ``east``, the one the fixture client.yaml lists.
STAGING = Staging(
    ("extensiv",), namespace="extensiv", raw=raw_tables("raw_extensiv_east")
)


def utc(text: str) -> datetime:
    """A UTC instant as staging keeps one: a timestamp without a zone."""
    return datetime.fromisoformat(text)


def test_raw_rows_become_keyed_and_named(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = tmp_path / "extensiv.duckdb"
    _ = STAGING.build(monkeypatch, raw)

    # The raw times are UTC instants, so staging reads the same in any zone.
    def staged(sql: str) -> list[tuple[object, ...]]:
        with duckdb.connect(str(raw), read_only=True) as db:
            _ = db.execute("set TimeZone = 'Pacific/Auckland'")
            return db.execute(sql).fetchall()

    assert staged(
        "select order_id, invoice_number, warehouse_transaction_price_calc_id, "
        "charge_label, charge_amount "
        "from extensiv_staging.stg_extensiv__order_billing_charges "
        "order by charge_index, detail_index"
    ) == [(101, "INV1", 42, "C", amount) for amount in (5, 3, 5, None, None)]
    assert staged(
        "select distinct ship_to_name, ship_to_company_name "
        "from extensiv_staging.stg_extensiv__orders"
    ) == [("A", "B")]
    assert staged(
        "select sum(allocated_primary_quantity) "
        "from extensiv_staging.stg_extensiv__order_items"
    ) == [(3,)]
    assert staged(
        "select connection, order_id, reference_number, order_status, is_closed, "
        "modified_at, processed_at, ship_to_postal_code, invoice_shipping_and_handling "
        "from extensiv_staging.stg_extensiv__orders order by 2"
    ) == [
        ("east", 101, "#101", "closed", True, utc("2026-01-02T17:30:00.123456"))
        + (utc("2026-01-02T17:00:00"), "19103", Decimal("4.95")),
        ("east", 102, "#102", "canceled", False, utc("2026-01-02T17:30:00.123456"))
        + (utc("2026-01-02T17:00:00"), "19103", Decimal("4.95")),
    ]
    assert rows(
        raw,
        "select order_item_id, order_id, item_index, sku, qualifier, quantity "
        "from extensiv_staging.stg_extensiv__order_items order by 1",
    ) == [
        (800, 101, 0, "BLANKET-1", "", Decimal(2)),
        (801, 101, 1, "BLANKET-1", "", Decimal(2)),
        (802, 102, 2, "BLANKET-1", "", Decimal(2)),
    ]
    assert staged(
        "select package_id, order_id, package_definition, weight, created_at "
        "from extensiv_staging.stg_extensiv__packages"
    ) == [(701, 101, "Box", Decimal("1.5"), utc("2026-01-02T16:45:00"))]
    assert staged(
        "select receiver_id, receiver_status, carrier, arrived_at "
        "from extensiv_staging.stg_extensiv__receivers"
    ) == [(5, "closed", "FedEx Freight", utc("2026-01-02T05:00:00"))]
    assert rows(
        raw,
        "select receive_item_id, receiver_id, sku, quantity, location_name "
        "from extensiv_staging.stg_extensiv__receiver_items",
    ) == [(905, 5, "BLANKET-1", Decimal(24), "A-01")]
    assert rows(
        raw,
        "select facility_id, item_id, sku, qualifier, available_quantity "
        "from extensiv_staging.stg_extensiv__stock order by 2",
    ) == [(3, 41, "SKU-41", "", Decimal(20)), (3, 42, "SKU-42", "", Decimal(20))]


def test_upgrade_keeps_amounts_for_an_order_no_longer_returned(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = tmp_path / "upgrade.duckdb"
    # Order 101 remains as it was after raw_upgrade added the nullable columns.
    with duckdb.connect(str(raw)) as db:
        _ = db.execute(raw_tables("raw_extensiv_east"))
        _ = db.execute("""
            update raw_extensiv_east.order_billing__charges
            set charge_amount = null, warehouse_transaction_price_calc_id = null,
                charge_label = null;
            update raw_extensiv_east.order_billing__charges
            set charge_per_unit = -2.25, num_units = 3.5
            where charge_index = 0 and detail_index = 0;
            update raw_extensiv_east.order_billing__charges
            set charge_per_unit = null where charge_index = 1;
            update raw_extensiv_east.order_billing__charges
            set charge_per_unit = 0.000000001, num_units = 0.1
            where charge_index = 2 and detail_index = 1;
        """)
    _connections(tmp_path, monkeypatch, "east")
    _ = build_models(raw, namespace="extensiv")
    view = "extensiv_staging.stg_extensiv__order_billing_charges"
    assert rows(
        raw, f"select charge_amount from {view} order by charge_index, detail_index"
    ) == [(Decimal("-7.875"),), (3,), (20,), (None,), (None,)]
    assert rows(raw, f"select sum(charge_amount) from {view}") == [(Decimal("15.125"),)]


def _connections(folder: Path, monkeypatch: pytest.MonkeyPatch, *names: str) -> None:
    """A client.yaml whose Extensiv block lists connections ``names``."""
    client = folder / "client.yaml"
    _ = client.write_text(
        "version: 1\nclient: fixture\nreporting_time_zone: America/New_York\n"
        "warehouse: snowflake\nsources:\n  extensiv:\n"
        + "".join(
            f"    {name}:\n      customer_id: '12'\n      facility_id: '3'\n"
            "      time_zone: America/New_York\n      history_start: 2026-01-01\n"
            for name in names
        )
    )
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(client))


def test_each_connection_is_read_and_named(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = tmp_path / "extensiv.duckdb"
    with duckdb.connect(str(raw)) as db:
        # b has the same IDs and dlt IDs as a, at another facility.
        _ = db.execute(
            raw_tables("raw_extensiv_a")
            + raw_tables("raw_extensiv_b")
            + "update raw_extensiv_b.stock set facility_id = 4;"
        )
    _connections(tmp_path, monkeypatch, "a", "b")
    _ = build_models(raw, namespace="extensiv")

    assert rows(
        raw,
        "select connection, facility_id, count(*) "
        "from extensiv_staging.stg_extensiv__stock group by 1, 2 order by 1",
    ) == [("a", 3, 2), ("b", 4, 2)]
    # The same dlt IDs in both connections join only within their own.
    for model, expected in (
        ("orders", [("a", 2), ("b", 2)]),
        ("order_billing_charges", [("a", 5), ("b", 5)]),
        ("order_items", [("a", 3), ("b", 3)]),
        ("packages", [("a", 1), ("b", 1)]),
        ("receivers", [("a", 1), ("b", 1)]),
        ("receiver_items", [("a", 1), ("b", 1)]),
    ):
        assert (
            rows(
                raw,
                "select connection, count(*) "
                f"from extensiv_staging.stg_extensiv__{model} group by 1 order by 1",
            )
            == expected
        ), model
