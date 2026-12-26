"""Adopting copied Shopify orders, which have nested tables and support a history
trim: an adoption keeps to the retention a load must (ADR 0065, ADR 0113)."""

from collections.abc import Iterator
from datetime import date
from pathlib import Path
from zoneinfo import ZoneInfo

import dagster as dg
import pytest

from analytics_ingestion.kit.history_trim import (
    ConfirmedTrim,
    Trim,
    apply_trim,
    preview_trim,
)
from analytics_ingestion.kit.windowed import pipeline as windowed_pipeline
from analytics_ingestion.shopify.history_trim import ORDERS
from tests.client_files import client
from tests.dagster_runs import report
from tests.history_adopt import problem, run_adoption, warehouse
from tests.shopify_fakes import FakeShop, order
from tests.source_environment import write_settings
from tests.test_order_source import run as load_orders

DAY = "2026-10-01"
KEY = dg.AssetKey(["raw", "shopify_orders", "orders"])
ASK = {"source": "shopify_orders", "first_day": DAY, "last_day": DAY}
CLIENT = "sources:\n  shopify_orders:\n    history_start: 2026-09-01\n"
RETAINED = f"{CLIENT}    retain_from: 2026-09-01\n"
PLACED = "update raw_shopify_orders.orders set processed_at = timestamptz "


@pytest.fixture
def instance() -> Iterator[dg.DagsterInstance]:
    with dg.instance_for_test() as opened:
        yield opened


@pytest.fixture
def env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """The environment of a warehouse that holds one copied order."""
    found = write_settings(tmp_path)
    for name, value in found.items():
        monkeypatch.setenv(name, value)
    _ = client(monkeypatch, tmp_path, CLIENT)
    shop = FakeShop()
    shop.add(order(1))
    _ = load_orders(tmp_path, shop)
    return found


@pytest.fixture
def trimmed(
    env: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A history trim to client.yaml's cutoff has committed."""
    _ = client(monkeypatch, tmp_path, RETAINED)
    trim = Trim("shopify_orders", date(2026, 9, 1), ZoneInfo("UTC"))
    pipeline = windowed_pipeline(trim.source, env)
    counts = preview_trim(pipeline, trim, ORDERS)
    _ = apply_trim(pipeline, trim, ORDERS, ConfirmedTrim(counts, "confirmed"))


def previewed(instance: dg.DagsterInstance) -> dict[str, str]:
    """What an apply asks for after a preview that passes."""
    preview = run_adoption(instance, "preview", ASK)
    assert preview.success
    return {**ASK, "preview_run_id": preview.run_id}


def assert_refused(
    instance: dg.DagsterInstance, reviewed: dict[str, str], why: str
) -> None:
    """Neither a new preview nor an apply of the ``reviewed`` one passes."""
    for mode, ask in (("preview", ASK), ("apply", reviewed)):
        found = problem(run_adoption(instance, mode, ask))
        assert found.startswith("Nothing was recorded")
        assert why in found
    assert not instance.get_materialized_partitions(KEY)


@pytest.mark.usefixtures("env")
def test_an_apply_refuses_a_nested_table_the_preview_did_not_call_absent(
    instance: dg.DagsterInstance, tmp_path: Path
) -> None:
    preview = run_adoption(instance, "preview", ASK)
    assert "orders__lines" not in str(report(preview)["absent_tables"])
    warehouse(tmp_path, "drop table raw_shopify_orders.orders__lines")

    ask = {**ASK, "preview_run_id": preview.run_id}
    changed = problem(run_adoption(instance, "apply", ask))

    assert changed.startswith("Nothing was recorded")
    assert "absent tables changed" in changed
    assert not instance.get_materialized_partitions(KEY)


@pytest.mark.usefixtures("env")
def test_a_cutoff_whose_trim_has_not_run_is_refused(
    instance: dg.DagsterInstance, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    reviewed = previewed(instance)
    _ = client(monkeypatch, tmp_path, RETAINED)

    assert_refused(instance, reviewed, "history trim is still pending")


@pytest.mark.usefixtures("trimmed")
def test_a_cutoff_removed_after_its_trim_is_refused(
    instance: dg.DagsterInstance, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """client.yaml no longer has it, but the warehouse keeps its receipt."""
    reviewed = previewed(instance)
    _ = client(monkeypatch, tmp_path, CLIENT)

    assert_refused(instance, reviewed, "already applied cutoff of 2026-09-01")


@pytest.mark.usefixtures("trimmed")
def test_a_copy_that_brings_back_trimmed_rows_is_refused(
    instance: dg.DagsterInstance, tmp_path: Path
) -> None:
    reviewed = previewed(instance)
    warehouse(tmp_path, f"{PLACED}'2026-08-31 12:00:00Z'")
    assert_refused(instance, reviewed, "rows from before 2026-09-01")

    warehouse(tmp_path, f"{PLACED}'2026-09-01 00:00:00Z'")
    assert run_adoption(instance, "apply", previewed(instance)).success
    assert instance.get_materialized_partitions(KEY) == {DAY}
