"""Extensiv fails a read whose pages, keys or values would load wrongly,
against an offline fake."""

import traceback
from pathlib import Path
from typing import cast

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.extensiv import source as extensiv_source
from analytics_ingestion.extensiv.tables import CUSTOMER_REL
from analytics_ingestion.kit.windowed import load
from tests.conftest import ThrottledAdapter
from tests.extensiv_fakes import (
    CUSTOMER,
    END,
    EXTENSIV,
    START,
    TOO_PRECISE,
    FakeExtensiv,
    Record,
    customer,
    environment,
    stock,
)


@pytest.mark.parametrize("table", ["orders", "stock"])
def test_a_list_short_of_its_total_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, table: str
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.hidden = 1

    with pytest.raises(
        PipelineStepFailed, match="said a page holds [35] records but sent [24]"
    ):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), [table])


def test_stock_past_a_page_of_one_item_fails(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An item range can't split one item's qualifiers."""
    monkeypatch.setattr(extensiv_source, "PAGE_SIZE", 2)
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.stock = [stock(41), stock(41), stock(41)]
    for row, qualifier in zip(extensiv.stock, "abc", strict=True):
        row["qualifier"] = qualifier

    with pytest.raises(PipelineStepFailed, match=r"more than a page of item \[41\]"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])


def test_stock_without_an_item_id_fails_before_a_split(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A row with no ID falls in no item range, so a split would drop it,
    whether it is on the first page or past it."""
    monkeypatch.setattr(extensiv_source, "PAGE_SIZE", 2)
    extensiv = FakeExtensiv().install(throttled_adapter)
    cast(Record, extensiv.stock[0]["itemIdentifier"])["id"] = None

    with pytest.raises(PipelineStepFailed, match="stock row without its item ID"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])

    extensiv.stock = [stock(41), stock(42), stock(43)]
    cast(Record, extensiv.stock[2]["itemIdentifier"])["id"] = None
    with pytest.raises(PipelineStepFailed, match="held 2 of its 3"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])


def test_a_customer_id_that_rounds_to_this_one_reads_no_stock(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    # A float decode rounds this to the connection's customer.
    found = f'[{{"readOnly": {{"customerId": {CUSTOMER}.0000000000000001}}}}]'
    extensiv.customer_json = (
        f'{{"totalResults": 1, "_embedded": {{"{CUSTOMER_REL}": {found}}}}}'
    )

    with pytest.raises(PipelineStepFailed, match="stock is not read"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])
    assert extensiv.asked("inventory/stocksummaries") == []


def test_stock_outside_its_item_range_fails(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An answer that ignores the range would load items twice, and a
    split it ignores would never end."""
    monkeypatch.setattr(extensiv_source, "PAGE_SIZE", 2)
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.ignores_range = True

    with pytest.raises(PipelineStepFailed, match="outside the item range"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])


def test_stock_checks_the_customer_at_every_sign_in(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A renewed token could see more customers than the checked one, so
    each token is checked before stock is asked for with it."""
    monkeypatch.setattr(extensiv_source, "PAGE_SIZE", 2)
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.expires_in = 60  # Shorter than the early renewal: every ask renews.
    extensiv.between_pages.append(
        lambda: extensiv.customers.append(customer(CUSTOMER + 1))
    )

    with pytest.raises(PipelineStepFailed, match="stock is not read"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])

    assert len(extensiv.asked("inventory/stocksummaries")) == 1
    assert len(extensiv.asked("customers")) == 2


def test_a_page_out_of_id_order_fails_before_paging_past_it(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Paging past the last ID of [1, 3, 2, 5] would skip order 4."""
    monkeypatch.setattr(extensiv_source, "PAGE_SIZE", 4)
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.unsorted = True
    extensiv.orders = [extensiv.orders[i] for i in (0, 2, 1, 4, 3)]

    with pytest.raises(PipelineStepFailed, match="sent a page out of readOnly.orderId"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["orders"])

    assert len(extensiv.asked("orders")) == 1


@pytest.mark.parametrize("value", [2**63, -(2**63) - 1, "9223372036854775808"])
def test_an_id_too_large_for_bigint_fails_without_repeating_it(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, value: object
) -> None:
    """DuckDB would refuse it at load, leaving a package every later run
    retries before reading Extensiv again."""
    extensiv = FakeExtensiv().install(throttled_adapter)
    cast(Record, extensiv.stock[0]["itemIdentifier"])["id"] = value

    with pytest.raises(
        PipelineStepFailed, match="item_identifier__id that is out of range"
    ) as failed:
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])

    assert "922337203685477580" not in "".join(traceback.format_exception(failed.value))


def test_stock_sent_twice_fails_without_repeating_its_key(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    """An ID as text and as a number is the same key once loaded."""
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.stock[0]["qualifier"] = extensiv.stock[1]["qualifier"] = "Ada"
    item = cast(Record, extensiv.stock[1]["itemIdentifier"])
    item["id"] = str(cast(Record, extensiv.stock[0]["itemIdentifier"])["id"])

    with pytest.raises(
        PipelineStepFailed,
        match="stock sent one item_identifier__id, qualifier twice",
    ) as failed:
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["stock"])

    assert "Ada" not in "".join(traceback.format_exception(failed.value))


def test_a_line_sent_twice_in_one_order_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    embedded = cast(Record, extensiv.orders[0]["_embedded"])
    lines = cast(list[Record], next(iter(embedded.values())))
    lines.append(lines[0])

    with pytest.raises(
        PipelineStepFailed,
        match="orders items sent one read_only__order_item_id twice",
    ):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["orders"])


@pytest.mark.parametrize(
    ("value", "reason"),
    [
        ("twelve", "is not a number"),
        (True, "is not a number"),
        (TOO_PRECISE, "has more than 9 decimal places"),
    ],
)
def test_an_amount_that_would_change_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, value: object, reason: str
) -> None:
    """Amounts load as decimal(38, 9); one that would round, or that is not
    a number, fails rather than loading changed."""
    extensiv = FakeExtensiv().install(throttled_adapter)
    embedded = cast(Record, extensiv.orders[0]["_embedded"])
    cast(list[Record], next(iter(embedded.values())))[0]["fulfillInvSalePrice"] = value

    with pytest.raises(
        PipelineStepFailed, match=f"sent a fulfill_inv_sale_price that {reason}"
    ):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["orders"])


def test_the_token_is_renewed_before_it_expires(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Extensiv's token lasts an hour, so a long read signs in again rather
    than failing partway."""
    monkeypatch.setattr(extensiv_source, "PAGE_SIZE", 2)
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.expires_in = 60

    report = load(EXTENSIV, environment(tmp_path), (START, END))

    assert report["orders_rows"] == 5
    assert len(extensiv.logins) > 1
    # Each request signs in again; a customer check shares its token with
    # the stock request it clears.
    checks = len(extensiv.asked("customers"))
    assert checks == len(extensiv.asked("inventory/stocksummaries"))
    assert len(set(extensiv.headers)) == len(extensiv.headers) - checks


@pytest.mark.parametrize(
    "case",
    [
        ("orders", "items", "orderItemId"),
        ("orders", "packages", "packageId"),
        ("receivers", "items", "receiveItemId"),
    ],
)
def test_a_line_or_package_without_its_id_fails_the_read(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    case: tuple[str, str, str],
) -> None:
    """A reread replaces a record's lines and packages, so one without its
    ID fails rather than replacing the loaded one."""
    table, child, field = case
    extensiv = FakeExtensiv().install(throttled_adapter)
    record = (extensiv.orders if table == "orders" else extensiv.receivers)[0]
    read_only = cast(Record, record["readOnly"])
    if child == "packages":
        del cast(list[Record], read_only["packages"])[0][field]
    else:
        embedded = cast(Record, record["_embedded"])
        line = cast(list[Record], next(iter(embedded.values())))[0]
        del cast(Record, line["readOnly"])[field]

    with pytest.raises(PipelineStepFailed, match=f"{child} row without"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), [table])


@pytest.mark.parametrize("path", ["orders", "inventory/stocksummaries"])
def test_an_error_answer_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, path: str
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    extensiv.refused.add(path)

    with pytest.raises(PipelineStepFailed, match="403"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END))


@pytest.mark.parametrize("value", ["Call Ada at 555-0100", {"name": "Ada"}])
def test_a_time_that_is_not_a_time_fails_without_repeating_it(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, value: object
) -> None:
    extensiv = FakeExtensiv().install(throttled_adapter)
    cast(Record, extensiv.orders[0]["readOnly"])["creationDate"] = value

    with pytest.raises(PipelineStepFailed, match="read_only__creation_date") as failed:
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["orders"])

    assert "Ada" not in "".join(traceback.format_exception(failed.value))
