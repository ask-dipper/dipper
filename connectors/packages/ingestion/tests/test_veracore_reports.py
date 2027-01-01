"""VeraCore's Dynamic Reporting tables: a task, its status, then its rows."""

from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.veracore import reports
from analytics_ingestion.veracore.source import source
from tests.conftest import ThrottledAdapter
from tests.source_environment import SETTINGS, VERACORE_CONNECTION
from tests.veracore_fakes import END, START, FakeVeraCore, environment, rows
from tests.veracore_report_fakes import STOCK

VERACORE = source(VERACORE_CONNECTION, "America/New_York")
SNAPSHOTS = ["inventory_balances", "backorders_detail"]
FIXTURE = SETTINGS[f"veracore_{VERACORE_CONNECTION}"]


@pytest.fixture(autouse=True)
def waits(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """The pauses between status checks, none of them slept."""
    slept: list[float] = []
    monkeypatch.setattr(reports.time, "sleep", slept.append)
    return slept


@pytest.mark.parametrize(
    "answer",
    [
        (206, '{"RowCount":0,"Data":[]}'),
        (200, '{"RowCount":1,"Data":[]}'),
        (200, '{"RowCount":false,"Data":[]}'),
        (200, '{"RowCount":0,"Data":[],"Error":"Incomplete"}'),
        (200, '{"RowCount":0}'),
    ],
)
def test_an_incomplete_report_never_clears_open_backorders(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
    answer: tuple[int, str],
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    env = environment(tmp_path)
    _ = load(VERACORE, env, (START, END), ["backorders_detail"])
    original = api.reports.answer

    def incomplete(path: str, body: object) -> tuple[int, str]:
        if path.endswith("/status") or path == "api/reports":
            return original(path, body)
        return answer

    monkeypatch.setattr(api.reports, "answer", incomplete)
    with pytest.raises(PipelineStepFailed, match="VeraCore"):
        _ = load(VERACORE, env, (START, END), ["backorders_detail"])

    assert rows(
        tmp_path, "select count(*) from raw_veracore_oms.backorders_detail"
    ) == [(1,)]


@pytest.mark.parametrize(
    ("status", "message"),
    [
        ("Request Too Large", "over VeraCore's 100 MB limit"),
        ("Failed", "answered status 'Failed'"),
    ],
)
def test_a_report_that_will_not_finish_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, status: str, message: str
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    veracore.reports.waits = ["Created", status]

    with pytest.raises(PipelineStepFailed, match=message):
        _ = load(VERACORE, environment(tmp_path), (START, END), ["inventory_balances"])


def test_a_report_still_running_after_the_wait_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, waits: list[float]
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    veracore.reports.waits = ["Processing"] * 1000

    with pytest.raises(PipelineStepFailed, match="was not done after 900 seconds"):
        _ = load(VERACORE, environment(tmp_path), (START, END), ["inventory_balances"])
    assert sum(waits) == reports.WAIT_SECONDS


def test_a_report_without_a_required_column_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    veracore = FakeVeraCore().install(throttled_adapter)
    veracore.reports.held["Inventory (By Warehouse)"] = [
        {name: value for name, value in STOCK.items() if name != "Product ID"}
    ]

    with pytest.raises(PipelineStepFailed, match="has no column 'Product ID'"):
        _ = load(VERACORE, environment(tmp_path), (START, END), ["inventory_balances"])


def test_a_report_the_user_cannot_read_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    _ = FakeVeraCore().install(throttled_adapter)
    settings = {**FIXTURE, "backorders_report": "Missing"}

    with pytest.raises(PipelineStepFailed, match="api/reports failed: HTTP 500"):
        _ = load(
            VERACORE,
            environment(tmp_path, settings),
            (START, END),
            ["backorders_detail"],
        )
