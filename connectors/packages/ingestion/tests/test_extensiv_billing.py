"""Extensiv detail amounts and connection-scoped sensitive fields."""

import traceback
from dataclasses import replace
from decimal import Decimal
from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.extensiv.source import source
from analytics_ingestion.kit.windowed import load
from tests.conftest import ThrottledAdapter
from tests.extensiv_fakes import (
    CONNECTION,
    END,
    EXTENSIV,
    START,
    FakeExtensiv,
    environment,
    rows,
)
from tests.source_environment import EXTENSIV_CONNECTION

RAW = f"raw_extensiv_{EXTENSIV_CONNECTION}"


def test_amounts_use_a_subtotal_only_for_one_unpriced_line(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeExtensiv().install(throttled_adapter)
    api.orders = api.orders[:1]
    api.orders[0]["billing"] = {
        "billingCharges": [
            {
                "subtotal": 21,
                "details": [
                    {
                        "warehouseTransactionPriceCalcId": "42",
                        "chargePerUnit": "1.000000001",
                        "numUnits": 3,
                    },
                    {"chargePerUnit": -2},
                    {"chargePerUnit": 5, "numUnits": 0},
                    {"numUnits": 2},
                    {"chargeAmount": 99},
                    {"chargePerUnit": "12345678901234567890.123456789", "numUnits": 2},
                ],
            },
            {"subtotal": 4, "details": [{"chargePerUnit": 0}]},
            {"subtotal": 5, "details": [{}]},
            {"subtotal": 6},
            {},
        ]
    }
    _ = load(EXTENSIV, environment(tmp_path), (START, END), ["order_billing"])
    assert rows(
        tmp_path,
        "select warehouse_transaction_price_calc_id, charge_amount "
        f"from {RAW}.order_billing__charges order by charge_index, detail_index",
    ) == [(42, Decimal("3.000000003"))] + [
        (None, value)
        for value in (
            -2,
            0,
            None,
            None,
            Decimal("24691357802469135780.246913578"),
            0,
            5,
            6,
            None,
        )
    ]


def test_unrepresentable_product_fails_without_rounding(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeExtensiv().install(throttled_adapter)
    detail = {"chargePerUnit": "0.000000001", "numUnits": "0.1"}
    api.orders[0]["billing"] = {"billingCharges": [{"details": [detail]}]}
    with pytest.raises(PipelineStepFailed, match="charge_amount"):
        _ = load(EXTENSIV, environment(tmp_path), (START, END), ["order_billing"])


def test_malformed_label_fails_without_its_value(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeExtensiv().install(throttled_adapter)
    detail = {"chargeLabel": ["REDACTION_SENTINEL"]}
    api.orders[0]["billing"] = {"billingCharges": [{"details": [detail]}]}
    enabled = source(
        EXTENSIV_CONNECTION, replace(CONNECTION, collect_charge_labels=True)
    )
    with pytest.raises(PipelineStepFailed, match="charge_label") as failure:
        _ = load(enabled, environment(tmp_path), (START, END), ["order_billing"])
    assert "REDACTION_SENTINEL" not in "".join(
        traceback.format_exception(failure.value)
    )


def test_sensitive_fields_are_independent_and_clear_on_reread(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeExtensiv().install(throttled_adapter)
    api.orders = api.orders[:1]
    api.orders[0]["shipTo"] = {"name": "A", "companyName": "B", "phone": "X"}
    api.orders[0]["billing"] = {
        "billingCharges": [{"chargeLabel": "X", "details": [{"chargeLabel": "C"}, {}]}]
    }
    env = environment(tmp_path)
    for names, labels in [(True, False), (False, True), (False, False)]:
        config = replace(
            CONNECTION, collect_recipient_names=names, collect_charge_labels=labels
        )
        _ = load(source(EXTENSIV_CONNECTION, config), env, (START, END))
        assert rows(
            tmp_path, f"select ship_to__name, ship_to__company_name from {RAW}.orders"
        ) == [("A", "B") if names else (None, None)]
        assert rows(
            tmp_path,
            f"select charge_label from {RAW}.order_billing__charges "
            "order by detail_index",
        ) == [("C" if labels else None,), (None,)]
