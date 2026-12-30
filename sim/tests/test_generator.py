"""Tests for history seeding, 10 quiet ticks, and bounded knob causality."""

from __future__ import annotations

from datetime import date
from pathlib import Path

from dipper_sim.lake import open_lake
from dipper_sim.runner import clock_path, init_run, lake_path, tick_day, world_path
from dipper_sim.world import EmailCampaign, PurchaseOrder, load_world, save_world


def test_seed_history_and_ten_quiet_ticks(tmp_path: Path) -> None:
    run_dir = tmp_path / "run"
    state, counts = init_run(run_dir, start_date=date(2026, 1, 1), history_days=120, seed=42)
    assert counts["history_days"] == 120
    assert counts["orders"] > 2_000
    assert clock_path(run_dir).read_text(encoding="utf8").strip() == "2025-12-31T14:00:00Z"

    with open_lake(lake_path(run_dir), read_only=True) as conn:
        min_date, max_date, order_count = conn.execute(
            "select min(order_date), max(order_date), count(*) "
            "from acme_staging.stg_shopify_orders__orders"
        ).fetchone()
        assert min_date == date(2025, 9, 3)
        assert max_date == date(2025, 12, 31)
        assert order_count == counts["orders"]

    total_new_orders = 0
    for day in range(1, 11):
        res = tick_day(run_dir)
        assert res.day_index == day
        assert res.orders > 0
        total_new_orders += res.orders

    assert clock_path(run_dir).read_text(encoding="utf8").strip() == "2026-01-10T14:00:00Z"

    with open_lake(lake_path(run_dir), read_only=True) as conn:
        max_date, order_count = conn.execute(
            "select max(order_date), count(*) from acme_staging.stg_shopify_orders__orders"
        ).fetchone()
        assert max_date == date(2026, 1, 10)
        assert order_count == counts["orders"] + total_new_orders

        cov_max = conn.execute(
            "select cast(max(complete_until) as date) from pipelines.coverage"
        ).fetchone()[0]
        assert cov_max == date(2026, 1, 10)


def test_knobs_visibly_affect_inventory_returns_and_campaigns(tmp_path: Path) -> None:
    run_dir = tmp_path / "run-knobs"
    init_run(run_dir, start_date=date(2026, 2, 1), history_days=30, seed=11)

    state = load_world(world_path(run_dir))
    # 1. Low stock + open PO delayed by 2 days via supplier_delay_days_by_sku
    state.inventory["ACME-102"].on_hand = 2
    state.open_pos.append(
        PurchaseOrder(
            po_id="PO-HOODIE-1",
            sku="ACME-102",
            quantity=100,
            ordered_date=date(2026, 1, 20),
            expected_arrival_date=date(2026, 2, 2),
        )
    )
    state.knobs.supplier_delay_days_by_sku["ACME-102"] = 2

    # 2. High return-rate spike on ACME-101
    state.knobs.sku_return_rate_overrides["ACME-101"] = 0.65
    state.knobs.sku_demand_multipliers["ACME-101"] = 2.5

    # 3. Active email campaign launching Day 1 targeting VIPs for ACME-102
    state.email_campaigns.append(
        EmailCampaign(
            campaign_id="CMP-VIP-1",
            name="VIP Hoodie Drop",
            segment="vip",
            send_date=date(2026, 2, 1),
            audience_size=2000,
            featured_sku="ACME-102",
            conversion_multiplier=2.5,
        )
    )
    save_world(state, world_path(run_dir))

    # Day 1 (Feb 1): campaign fires, ACME-102 stocks out (on_hand started at 2)
    r1 = tick_day(run_dir)
    assert r1.sim_date == date(2026, 2, 1)
    assert r1.pos_received == ()
    assert r1.stockout_units > 0

    # Day 2 (Feb 2): expected_arrival_date, but delayed 2 days -> NOT received yet
    r2 = tick_day(run_dir)
    assert r2.pos_received == ()

    # Day 3 (Feb 3): still delayed
    r3 = tick_day(run_dir)
    assert r3.pos_received == ()

    # Day 4 (Feb 4): PO arrives (+100 units)
    r4 = tick_day(run_dir)
    assert r4.pos_received == ("PO-HOODIE-1",)

    with open_lake(lake_path(run_dir), read_only=True) as conn:
        hoodie_on_hand = conn.execute(
            "select on_hand from acme_staging.stg_shopify_inventory__inventory_levels "
            "where sku = 'ACME-102'"
        ).fetchone()[0]
        assert hoodie_on_hand > 50

        klaviyo_rows = conn.execute(
            "select sum(sends), sum(clicks) from acme_staging.stg_klaviyo__campaign_daily "
            "where campaign_id = 'CMP-VIP-1'"
        ).fetchone()
        assert klaviyo_rows[0] == 2000
        assert klaviyo_rows[1] > 50

        tee_returns = conn.execute(
            "select count(*) from acme_staging.stg_loop_returns__return_lines "
            "where sku = 'ACME-101' and return_date >= date '2026-02-01'"
        ).fetchone()[0]
        assert tee_returns > 10
