"""VeraCore's order list: unprocessed orders first, then the window's."""

from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.veracore.orders import products
from analytics_ingestion.veracore.source import source
from tests.conftest import ThrottledAdapter
from tests.source_environment import VERACORE_CONNECTION
from tests.veracore_fakes import (
    END,
    START,
    FakeVeraCore,
    environment,
)

VERACORE = source(VERACORE_CONNECTION, "UTC")
TIMEOUT = "An unexpected error occurred: Execution Timeout Expired."
LOW = "request.streamAssignedUTCStartDate"
HIGH = "request.streamAssignedUTCEndDate"


def test_multi_box_repeats_do_not_multiply_partial_cancellations() -> None:
    unit = {
        "Items": [{"ID": "A", "QuantityOrdered": 2}, {"ID": "B", "QuantityOrdered": 0}]
    }
    shipment = {"ShippingUnits": [unit, unit], "ShipTo": {"City": "Austin"}}
    other = {**shipment, "ShipTo": {"City": "Denver"}}
    order: dict[str, object] = {
        "CurrentOrderStatus": "Canceled",
        "Shipments": [shipment, {**shipment, "ShippingUnits": [unit]}, shipment, other],
    }
    assert [(p["ship_to_city"], p["quantity_ordered"]) for p in products(order)] == [
        ("Austin", 2),
        ("Austin", 0),
        ("Denver", 2),
        ("Denver", 0),
    ]


@pytest.mark.parametrize("unprocessed", [True, False])
def test_order_timeouts_fail_when_no_more_splits_are_allowed(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, unprocessed: bool
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    # A successful first half must not reset the budget for its sibling.
    veracore.errors["api/Orders"] = (
        [TIMEOUT] if unprocessed else [None, TIMEOUT, None, *([TIMEOUT] * 7)]
    )

    with pytest.raises(PipelineStepFailed, match="Execution Timeout Expired"):
        _ = load(VERACORE, environment(tmp_path), (START, END), ["orders"])
    assert len(veracore.asked("api/Orders")) == (1 if unprocessed else 10)


def test_server_limit_splits_the_order_period_not_the_waiting_list(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors["api/Orders"] = [None, (500, "<html>timeout</html>")]
    report = load(VERACORE, environment(tmp_path), (START, END), ["orders"])
    assert report["orders_rows"] == 3
    _, whole, left, right = api.asked("api/Orders")
    assert (
        left[LOW] == whole[LOW]
        and left[HIGH] == right[LOW]
        and right[HIGH] == whole[HIGH]
    )


def test_range_refusal_with_partial_rows_cannot_be_merged(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors["api/Orders"] = [
        None,
        (400, '{"Error":"5000+ orders","Orders":[{"Id":1}]}'),
    ]
    with pytest.raises(PipelineStepFailed, match="rows alongside a range refusal"):
        _ = load(VERACORE, environment(tmp_path), (START, END), ["orders"])
