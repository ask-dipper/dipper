"""Adopting copied Shopify orders, which have nested tables (ADR 0115)."""

from collections.abc import Iterator
from pathlib import Path

import dagster as dg
import pytest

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
