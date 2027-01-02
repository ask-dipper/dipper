"""Extensiv reads one window through dlt's REST source, against an offline fake."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import cast
from zoneinfo import ZoneInfo

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.extensiv.values import typed, utc
from analytics_ingestion.kit.windowed import load
from tests.conftest import ThrottledAdapter
from tests.extensiv_fakes import (
    CUSTOMER,
    END,
    EXTENSIV,
    FACILITY,
    START,
    TOKEN,
    ZONE,
    FakeExtensiv,
    Record,
    basic,
    counts,
    environment,
    local,
    order,
    rows,
)
from tests.source_environment import EXTENSIV_CONNECTION, EXTENSIV_SECRET


def test_a_window_signs_in_once_and_asks_only_for_its_scope_and_days(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)

    report = load(EXTENSIV, environment(tmp_path), (START, END))

    assert {
        name: report[f"{name}_rows"] for name in ("orders", "receivers", "stock")
    } == {
        "orders": 5,
        "receivers": 2,
        "stock": 3,
    }
    assert extensiv.logins == [
        (basic(), {"grant_type": "client_credentials", "user_login_id": "abc123"})
    ]
    assert set(extensiv.headers) == {f"Bearer {TOKEN}"}
    # Whole facility days: 05:00 UTC is midnight in New York in January.
    asked, billing = sorted(extensiv.asked("orders"), key=lambda ask: ask["detail"])
    assert billing["detail"] == "BillingDetails"
    schema = f"raw_extensiv_{EXTENSIV_CONNECTION}"
    assert rows(
        tmp_path,
        f"select allocated_primary_qty from {schema}.orders__items "
        "order by read_only__order_item_id limit 2",
    ) == [(2,), (None,)]
    assert rows(
        tmp_path,
        "select charge_index, charge_per_unit, num_units, subtotal "
        f"from {schema}.order_billing__charges order by 1 limit 1",
    ) == [(0, Decimal("2.5"), 2, 5)]
    assert asked["rql"] == (
        f"readOnly.customerIdentifier.id=={CUSTOMER};"
        f"readOnly.facilityIdentifier.id=={FACILITY};"
        "readOnly.lastModifiedDate=ge=2026-01-01T00:00:00;"
        "readOnly.lastModifiedDate=lt=2026-01-11T00:00:00"
    )
    assert (asked["sort"], asked["detail"], asked["itemdetail"]) == (
        "readOnly.orderId",
        "All",
        "Allocations",
    )
    [receipts] = extensiv.asked("inventory/receivers")
    assert (receipts["receiverType"], receipts["itemDetail"]) == ("4", "None")
    [stock] = extensiv.asked("inventory/stocksummaries")
    assert stock["rql"] == f"facilityId=={FACILITY}"


@pytest.mark.parametrize(
    "outsider",
    [
        order(9, local(3), scope=(CUSTOMER + 1, FACILITY)),
        order(9, local(3), scope=(CUSTOMER, FACILITY + 1)),
    ],
)
def test_a_record_outside_the_scope_fails_before_anything_loads(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, outsider: dict[str, object]
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.leak = True
    extensiv.orders.append(outsider)

    with pytest.raises(PipelineStepFailed, match="outside customer"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END))

    assert not (tmp_path / "state").exists() or not any(
        rows(
            tmp_path,
            "select 1 from information_schema.tables where table_name = 'orders'",
        )
    )


def test_stock_without_a_qualifier_loads_as_unqualified(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    del extensiv.stock[0]["qualifier"]
    extensiv.stock[1]["qualifier"] = None

    _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])

    assert (
        rows(
            tmp_path,
            f"select qualifier from raw_extensiv_{EXTENSIV_CONNECTION}.stock",
        )
        == [("",)] * 3
    )


def test_a_reread_order_replaces_its_row_and_packages_and_keeps_the_rest(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    env = environment(tmp_path)
    _ = load(EXTENSIV, env, (START, END))
    read_only = cast(Record, extensiv.orders[0]["readOnly"])
    extensiv.orders[0]["billing"] = {"billingCharges": []}
    read_only.update(status=2, lastModifiedDate=local(9), packages=[])

    _ = load(EXTENSIV, env, (END - timedelta(days=2), END))

    schema = f"raw_extensiv_{EXTENSIV_CONNECTION}"
    after = counts(tmp_path)
    assert (after["order_billing"], after["order_billing__charges"]) == (5, 8)
    assert rows(
        tmp_path,
        f"select o.read_only__order_id, o.read_only__status, count(p._dlt_id) "
        f"from {schema}.orders o left join {schema}.orders__packages p "
        "on p._dlt_parent_id = o._dlt_id group by 1, 2 order by 1",
    ) == [(1, 2, 0), (2, 1, 1), (3, 1, 1), (4, 1, 1), (5, 1, 1)]


def test_a_refused_sign_in_names_no_secret(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.refuse_login = True

    with pytest.raises(ValueError, match="Extensiv sign-in failed: HTTP 401") as failed:
        _ = load(EXTENSIV, environment(tmp_path), (START, END))

    assert EXTENSIV_SECRET not in str(failed.value)
    assert extensiv.requests == []


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("2026-01-15T12:00:00", datetime(2026, 1, 15, 17, tzinfo=UTC)),
        (
            "2026-07-15T12:00:00.1234567",
            datetime(2026, 7, 15, 16, 0, 0, 123456, tzinfo=UTC),
        ),
        # Fall back repeats 01:00-02:00; the first (daylight) one is taken.
        ("2026-11-01T01:30:00", datetime(2026, 11, 1, 5, 30, tzinfo=UTC)),
        ("2026-11-01T02:30:00", datetime(2026, 11, 1, 7, 30, tzinfo=UTC)),
        ("2026-03-08T03:30:00", datetime(2026, 3, 8, 7, 30, tzinfo=UTC)),
        # Spring forward skips 02:00-03:00; a skipped time takes standard time.
        ("2026-03-08T02:30:00", datetime(2026, 3, 8, 7, 30, tzinfo=UTC)),
        ("2026-01-15T12:00:00Z", datetime(2026, 1, 15, 12, tzinfo=UTC)),
    ],
)
def test_bare_facility_times_become_utc(text: str, expected: datetime) -> None:
    assert utc(text, ZoneInfo(ZONE)) == expected
    assert utc(None, ZoneInfo(ZONE)) is None


@pytest.mark.parametrize(
    ("text", "zone"),
    [
        ("0001-01-01T00:00:00", "Australia/Sydney"),
        ("9999-12-31T23:59:59", "America/New_York"),
    ],
)
def test_a_time_with_no_utc_equivalent_fails_naming_its_field(
    text: str, zone: str
) -> None:
    with pytest.raises(ValueError, match="orders sent a at that is out of range"):
        _ = typed({"at": text}, {"at": ("timestamp", "")}, ZoneInfo(zone), "orders")
