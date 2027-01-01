"""VeraCore reads one window through dlt's REST source, against an offline fake."""

from datetime import timedelta
from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.veracore import reports
from analytics_ingestion.veracore.source import source
from tests.conftest import ThrottledAdapter
from tests.source_environment import SETTINGS, VERACORE_CONNECTION
from tests.veracore_fakes import (
    END,
    START,
    TOKEN,
    TOO_MANY,
    FakeVeraCore,
    canceled,
    environment,
)

HOUR = timedelta(hours=1)
VERACORE = source(VERACORE_CONNECTION, "UTC")
TABLES = ("warehouse_orders", "packages", "canceled_orders", "offers", "inventory")
ALL = (*TABLES, "orders", "inventory_balances", "backorders_detail", "receipts")


def test_a_window_signs_in_once_and_loads_every_table(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)

    waits: list[float] = []
    monkeypatch.setattr(reports.time, "sleep", waits.append)

    report = load(VERACORE, environment(tmp_path), (START, END))

    assert {name: report[f"{name}_rows"] for name in ALL} == {
        "warehouse_orders": 3,
        "packages": 6,
        "canceled_orders": 1,
        "offers": 2,
        "inventory": 2,
        "orders": 3,
        "inventory_balances": 1,
        "backorders_detail": 1,
        "receipts": 0,
    }
    assert veracore.logins == [
        {
            "userName": "fixture-user",
            "password": "fixture-password",
            "systemId": "FIXOMS",
        }
    ]
    assert set(veracore.headers) == {f"Bearer {TOKEN}"}
    # Bounds are UTC whole seconds, [start, end), asked in one request
    # while the window holds fewer orders than VeraCore's cap.
    assert veracore.asked("api/GetWarehouseOrders") == [
        {"startDate": "2026-01-01T00:00:00", "endDate": "2026-01-11T00:00:00"}
    ]
    # Packages page until a page comes back empty, with the window under
    # the names a paged request takes.
    packages = veracore.asked("api/GetPackages")
    assert [ask["request.page"] for ask in packages] == ["1", "2", "3", "4"]
    assert {ask["request.startDate"] for ask in packages} == {"2026-01-01T00:00:00"}


def test_orders_too_many_for_one_second_fail_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    # Bounds are whole seconds, so a second is as small as a range gets.
    veracore = FakeVeraCore().install(throttled_adapter)
    veracore.most = {"api/GetCanceledOrders": 1}
    veracore.held["api/GetCanceledOrders"] = [
        canceled(key, "2026-01-01T00:10:00") for key in (3, 4)
    ]

    with pytest.raises(PipelineStepFailed, match=r"5000\+ orders"):
        _ = load(
            VERACORE,
            environment(tmp_path),
            (START, START + HOUR),
            ["canceled_orders"],
        )
    assert veracore.asked("api/GetCanceledOrders")[-1] == {
        "startDate": "2026-01-01T00:10:00",
        "endDate": "2026-01-01T00:10:01",
    }


def test_the_cap_fails_a_paged_list_rather_than_loading_nothing(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    veracore.errors["api/GetPackages"] = [TOO_MANY]

    with pytest.raises(PipelineStepFailed, match=r"5000\+ orders"):
        _ = load(VERACORE, environment(tmp_path), (START, END), ["packages"])


def test_an_error_answer_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    veracore.errors["api/GetCanceledOrders"] = ["Access denied"]

    with pytest.raises(PipelineStepFailed, match="Access denied"):
        _ = load(VERACORE, environment(tmp_path), (START, END), ["canceled_orders"])


def test_a_bad_host_fails_before_any_request(tmp_path: Path) -> None:
    settings = {**SETTINGS[f"veracore_{VERACORE_CONNECTION}"], "host": "example.com"}

    with pytest.raises(ValueError, match=r"veracore_oms.json host must be"):
        _ = load(VERACORE, environment(tmp_path, settings), (START, END))


def test_null_packages_is_a_terminal_page_but_missing_is_not(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    env = environment(tmp_path)
    api.errors["api/GetPackages"] = [(200, '{"ShippingUnits":null}'), (200, "{}")]
    report = load(VERACORE, env, (START, END), ["packages"])
    assert report["packages_rows"] == 0
    with pytest.raises(PipelineStepFailed, match="malformed ShippingUnits"):
        _ = load(VERACORE, env, (START, END), ["packages"])
