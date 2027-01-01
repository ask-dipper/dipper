"""Google Sheets loads each tab it is given in full, against an offline fake
of the Sheets ``values`` endpoint, and the reference Dagster consumer runs
one unpartitioned asset per tab."""

from pathlib import Path
from urllib.parse import unquote

import dagster as dg
import pytest
from analytics_client_config.sources.google_sheets import SheetTab
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.defs.sources import build_definitions
from analytics_ingestion.google_sheets import source
from analytics_ingestion.kit.windowed import WindowedSource, load
from tests.client_files import client
from tests.conftest import ThrottledAdapter
from tests.google_sheets_fakes import (
    WINDOW,
    ZONE,
    FakeSheets,
    FakeTab,
    Values,
    environment,
    rows,
)
from tests.source_environment import SHEETS_CONNECTION

PRODUCTS = SheetTab("products", "sheet-1", 0)
PRICES = SheetTab("prices", "sheet-2", 1789)
DAILY = SheetTab("stock", "sheet-1", 42, daily_snapshots=True)
JOB = "google_sheets_c_products_load"
PRICES_JOB = "google_sheets_c_prices_load"
LISTED = """\
sources:
  google_sheets:
    c:
      tables:
        products: {spreadsheet_id: sheet-1, tab_id: 0}
        prices: {spreadsheet_id: sheet-2, tab_id: 1789}
    d:
      tables:
        products: {spreadsheet_id: sheet-3, tab_id: 5}
"""


def snapshot(tabs: tuple[SheetTab, ...]) -> WindowedSource:
    return source.snapshot(SHEETS_CONNECTION, tabs, ZONE)


CATALOG: Values = [
    ["SKU ", "Product Name", "", "Price", "Updated"],
    ["A-1", "Blanket", "note", "$10.00", "2026-01-05T00:00:00Z"],
    [],
    ["0042", "", "", "12"],
    ["B-2"],
]


def both() -> dict[tuple[str, int], FakeTab]:
    return {
        ("sheet-1", 0): FakeTab("Product catalog", CATALOG),
        ("sheet-2", 1789): FakeTab("Bob's {prices}", [["Day"], ["1/2/2026"]]),
    }


def test_a_tab_that_is_gone_fails_only_the_loads_that_read_it(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, monkeypatch: pytest.MonkeyPatch
) -> None:
    tabs = both()
    tabs[("sheet-2", 7)] = tabs.pop(("sheet-2", 1789))
    fake = FakeSheets(tabs).install(throttled_adapter, monkeypatch)
    env = environment(tmp_path)
    sheets = snapshot((PRODUCTS, PRICES))

    report = load(sheets, env, WINDOW, ["products"])
    assert fake.listed == ["sheet-1"]
    gone = "Spreadsheet sheet-2 has no tab with ID 1789, which loads prices"
    with pytest.raises(PipelineStepFailed, match=gone):
        _ = load(sheets, env, WINDOW, ["prices"])

    assert report["products_rows"] == 3
    assert [title for _, title, _ in fake.asked] == ["'Product catalog'"]
    assert rows(
        tmp_path, "select count(*) from raw_google_sheets_catalog.products"
    ) == [(3,)]


def test_a_daily_tab_may_not_name_a_column_like_the_snapshot_day(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, monkeypatch: pytest.MonkeyPatch
) -> None:
    tabs = {("sheet-1", 42): FakeTab("Stock", [["SKU", "_Snapshot Date"], ["A", "x"]])}
    _ = FakeSheets(tabs).install(throttled_adapter, monkeypatch)

    with pytest.raises(PipelineStepFailed, match="names a column _snapshot_date"):
        _ = load(snapshot((DAILY,)), environment(tmp_path), WINDOW)


def test_headers_that_name_one_column_twice_fail_the_load(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, monkeypatch: pytest.MonkeyPatch
) -> None:
    tabs = {("sheet-1", 0): FakeTab("Product catalog", [["SKU", "sku "], ["A", "B"]])}
    _ = FakeSheets(tabs).install(throttled_adapter, monkeypatch)

    with pytest.raises(PipelineStepFailed, match="repeats the column sku"):
        _ = load(snapshot((PRODUCTS,)), environment(tmp_path), WINDOW)


def definitions(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, body: str = LISTED
) -> dg.Definitions:
    env = environment(tmp_path)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    return build_definitions(
        client(monkeypatch, tmp_path, body), env, sources=("google_sheets",)
    )


def key(connection: str, table: str) -> dg.AssetKey:
    return dg.AssetKey(["raw", "google_sheets", connection, table])


def test_a_schedule_block_adds_a_stopped_refresh_for_each_tab(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    prices_with_schedule = (
        "        prices: {spreadsheet_id: sheet-2, tab_id: 1789, "
        "schedule: {refresh: daily}}\n"
    )
    body = LISTED.replace(
        "        prices: {spreadsheet_id: sheet-2, tab_id: 1789}\n",
        prices_with_schedule,
    ).replace("    d:\n", "      schedule: {refresh: hourly}\n    d:\n")
    defs = definitions(monkeypatch, tmp_path, body)

    by_job = {
        s.job_name: s
        for s in (defs.schedules or [])
        if isinstance(s, dg.ScheduleDefinition)
    }
    assert set(by_job) == {JOB, PRICES_JOB}
    assert by_job[JOB].default_status == dg.DefaultScheduleStatus.STOPPED
    # Products inherits its connection's schedule, so its tags name that
    # setting; prices sets its own (ADR 0081).
    assert by_job[JOB].tags["analytics/cadence-setting"] == (
        "sources.google_sheets.c.schedule.refresh"
    )
    assert by_job[JOB].tags["analytics/time-setting"] == (
        "sources.google_sheets.c.schedule.at"
    )
    assert by_job[PRICES_JOB].tags["analytics/cadence-setting"] == (
        "sources.google_sheets.c.tables.prices.schedule.refresh"
    )
    assert by_job[JOB].cron_schedule != by_job[PRICES_JOB].cron_schedule


def test_headers_alone_create_a_text_table(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = FakeSheets({("sheet-1", 0): FakeTab("Products", [["SKU"]])}).install(
        throttled_adapter, monkeypatch
    )
    _ = load(snapshot((PRODUCTS,)), environment(tmp_path), WINDOW)
    assert not rows(tmp_path, "select sku from raw_google_sheets_catalog.products")


def test_range_is_outside_the_quoted_tab_title() -> None:
    tab = SheetTab("products", "sheet-1", 0, column_range="Z:AA")
    assert unquote(source.path(tab, "Bob's")) == "sheet-1/values/'Bob''s'!Z:AA"
