"""Deterministic history seeder and incremental daily generator driven by `world.json`."""

from __future__ import annotations

import random
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from dipper_sim.catalog import CATALOG, CATALOG_BY_SKU, SEGMENTS
from dipper_sim.lake import (
    COVERAGE_SOURCES,
    JsonRow,
    append_rows,
    ensure_tables,
    open_lake,
    replace_rows,
)
from dipper_sim.world import EmailCampaign, WorldState

WEEKDAY_WEIGHT = (1.08, 1.0, 0.98, 1.0, 1.02, 0.94, 1.14)
MONTH_WEIGHT = {
    1: 0.78,
    2: 0.86,
    3: 0.95,
    4: 1.00,
    5: 1.06,
    6: 1.02,
    7: 0.96,
    8: 1.04,
    9: 1.05,
    10: 1.12,
    11: 1.28,
    12: 1.42,
}
CAMPAIGN_DECAY = (0.55, 0.22, 0.11, 0.06, 0.03, 0.02, 0.01)
RETURN_REASONS = ("Too small", "Too large", "Not as expected", "Arrived damaged", "Changed mind")
BASE_DAILY_ORDERS = 24


@dataclass
class DayBatch:
    """All rows generated for one simulated day."""

    sim_date: date
    orders: list[JsonRow] = field(default_factory=list)
    order_lines: list[JsonRow] = field(default_factory=list)
    sale_costs: list[JsonRow] = field(default_factory=list)
    inventory_history: list[JsonRow] = field(default_factory=list)
    return_headers: list[JsonRow] = field(default_factory=list)
    return_lines: list[JsonRow] = field(default_factory=list)
    klaviyo_campaign_daily: list[JsonRow] = field(default_factory=list)
    pos_received: list[str] = field(default_factory=list)
    stockout_units_total: int = 0


def _rng(seed: int, sim_date: date) -> random.Random:
    return random.Random(seed * 1_000_003 + sim_date.toordinal())


def _receive_arriving_pos(state: WorldState, sim_date: date) -> tuple[dict[str, int], list[str]]:
    received_by_sku: dict[str, int] = {}
    received_ids: list[str] = []
    for po in state.open_pos:
        if po.status != "open":
            continue
        extra_delay = state.knobs.supplier_delay_days_by_sku.get(po.sku, 0)
        arrival = po.effective_arrival_date + timedelta(days=extra_delay)
        if arrival <= sim_date:
            po.status = "received"
            po.received_date = sim_date
            if po.sku in state.inventory:
                state.inventory[po.sku].on_hand += po.quantity
            received_by_sku[po.sku] = received_by_sku.get(po.sku, 0) + po.quantity
            received_ids.append(po.po_id)
    return received_by_sku, received_ids


def _incoming_by_sku(state: WorldState) -> dict[str, int]:
    incoming: dict[str, int] = {}
    for po in state.open_pos:
        if po.status == "open":
            incoming[po.sku] = incoming.get(po.sku, 0) + po.quantity
    return incoming


def _sku_weights(state: WorldState, sim_date: date) -> tuple[list[str], list[float]]:
    month_idx = sim_date.month - 1
    skus: list[str] = []
    weights: list[float] = []
    for spec in CATALOG:
        mult = state.knobs.sku_demand_multipliers.get(spec.sku, 1.0)
        skus.append(spec.sku)
        weights.append(spec.base_weight * spec.seasons[month_idx] * mult)
    return skus, weights


def _campaign_activity(
    campaign: EmailCampaign,
    sim_date: date,
    rng: random.Random,
) -> tuple[JsonRow, int] | None:
    age = (sim_date - campaign.send_date).days
    if age < 0 or age >= len(CAMPAIGN_DECAY):
        return None
    decay = CAMPAIGN_DECAY[age]
    sends = campaign.audience_size if age == 0 else 0
    jitter = rng.uniform(0.92, 1.08)
    opens = round(campaign.audience_size * campaign.open_rate * decay * jitter)
    clicks = round(campaign.audience_size * campaign.click_rate * decay * jitter)
    unsubs = round(campaign.audience_size * campaign.unsubscribe_rate * decay * jitter)
    base_cvr = 0.08 * campaign.conversion_multiplier
    attributed_orders = max(0, round(clicks * base_cvr))
    row: JsonRow = {
        "campaign_id": campaign.campaign_id,
        "segment": campaign.segment,
        "metric_date": sim_date.isoformat(),
        "sends": sends,
        "opens": opens,
        "clicks": clicks,
        "unsubscribes": unsubs,
        "attributed_orders": attributed_orders,
        "attributed_revenue": 0.0,
    }
    return row, attributed_orders


def _pick_segment(rng: random.Random) -> str:
    names = list(SEGMENTS.keys())
    weights = list(SEGMENTS.values())
    return rng.choices(names, weights=weights, k=1)[0]


def _emit_order(
    state: WorldState,
    sim_date: date,
    rng: random.Random,
    *,
    skus: list[str],
    weights: list[float],
    segment: str,
    channel: str,
    campaign_id: str | None,
    featured_sku: str | None,
    mutate_inventory: bool,
    sold_by_sku: dict[str, int],
    shortfall_by_sku: dict[str, int],
    batch: DayBatch,
) -> float:
    order_num = state.next_order_number
    state.next_order_number += 1
    order_id = f"gid://shopify/Order/{order_num}"

    line_count = rng.choices([1, 2, 3], weights=[0.58, 0.30, 0.12], k=1)[0]
    chosen_skus: list[str] = []
    if featured_sku and featured_sku in CATALOG_BY_SKU:
        chosen_skus.append(featured_sku)
    while len(chosen_skus) < line_count:
        pick = rng.choices(skus, weights=weights, k=1)[0]
        if pick not in chosen_skus:
            chosen_skus.append(pick)

    gross_total = 0.0
    discount_total = 0.0
    cogs_total = 0.0
    units_total = 0
    order_lines_buf: list[JsonRow] = []
    costs_buf: list[JsonRow] = []

    for idx, sku in enumerate(chosen_skus, start=1):
        sku_state = state.inventory[sku]
        desired_qty = rng.choices([1, 2], weights=[0.84, 0.16], k=1)[0]
        if mutate_inventory:
            fulfilled_qty = min(desired_qty, sku_state.on_hand)
            shortfall = desired_qty - fulfilled_qty
            sku_state.on_hand -= fulfilled_qty
        else:
            fulfilled_qty = desired_qty
            shortfall = 0

        if shortfall > 0:
            shortfall_by_sku[sku] = shortfall_by_sku.get(sku, 0) + shortfall
            batch.stockout_units_total += shortfall

        if fulfilled_qty == 0:
            continue

        sold_by_sku[sku] = sold_by_sku.get(sku, 0) + fulfilled_qty
        unit_price = sku_state.unit_price
        line_gross = round(unit_price * fulfilled_qty, 2)
        has_discount = rng.random() < (state.knobs.discount_rate * 2.5)
        line_discount = (
            round(line_gross * min(0.45, state.knobs.discount_rate * 2.0), 2)
            if has_discount
            else 0.0
        )
        line_net = round(line_gross - line_discount, 2)
        unit_cost = round(sku_state.unit_cost * state.knobs.cogs_multiplier, 2)
        line_cost = round(unit_cost * fulfilled_qty, 2)

        line_id = f"gid://shopify/LineItem/{order_num * 10 + idx}"
        order_lines_buf.append(
            {
                "line_id": line_id,
                "order_id": order_id,
                "order_date": sim_date.isoformat(),
                "sku": sku,
                "quantity": fulfilled_qty,
                "unit_price": unit_price,
                "discount_amount": line_discount,
                "net_amount": line_net,
                "stockout_shortfall": shortfall,
            }
        )
        costs_buf.append(
            {
                "line_id": line_id,
                "order_id": order_id,
                "order_date": sim_date.isoformat(),
                "sku": sku,
                "quantity": fulfilled_qty,
                "unit_cost": unit_cost,
                "total_cost": line_cost,
            }
        )
        gross_total += line_gross
        discount_total += line_discount
        cogs_total += line_cost
        units_total += fulfilled_qty

    if units_total == 0:
        return 0.0

    net_total = round(gross_total - discount_total, 2)
    created_at = datetime(
        sim_date.year,
        sim_date.month,
        sim_date.day,
        rng.randint(8, 22),
        rng.randint(0, 59),
        rng.randint(0, 59),
        tzinfo=UTC,
    )
    batch.orders.append(
        {
            "order_id": order_id,
            "order_number": order_num,
            "created_at": created_at.isoformat(),
            "order_date": sim_date.isoformat(),
            "customer_segment": segment,
            "channel": channel,
            "campaign_id": campaign_id,
            "gross_sales": round(gross_total, 2),
            "discounts": round(discount_total, 2),
            "net_sales": net_total,
            "total_cogs": round(cogs_total, 2),
            "units": units_total,
        }
    )
    batch.order_lines.extend(order_lines_buf)
    batch.sale_costs.extend(costs_buf)
    return net_total


def generate_day(
    state: WorldState,
    sim_date: date,
    *,
    mutate_inventory: bool = True,
) -> DayBatch:
    """Deterministically generate one day's rows from `state` and `sim_date`."""
    rng = _rng(state.seed, sim_date)
    batch = DayBatch(sim_date=sim_date)

    received_by_sku: dict[str, int] = {}
    if mutate_inventory:
        received_by_sku, batch.pos_received = _receive_arriving_pos(state, sim_date)

    skus, weights = _sku_weights(state, sim_date)
    sold_by_sku: dict[str, int] = {}
    shortfall_by_sku: dict[str, int] = {}

    # Organic / paid baseline orders
    expected_orders = (
        BASE_DAILY_ORDERS
        * MONTH_WEIGHT[sim_date.month]
        * WEEKDAY_WEIGHT[sim_date.weekday()]
        * state.knobs.global_demand_multiplier
        * rng.uniform(0.88, 1.12)
    )
    organic_count = max(1, round(expected_orders))
    for _ in range(organic_count):
        channel = rng.choices(["web", "retail"], weights=[0.84, 0.16], k=1)[0]
        _emit_order(
            state,
            sim_date,
            rng,
            skus=skus,
            weights=weights,
            segment=_pick_segment(rng),
            channel=channel,
            campaign_id=None,
            featured_sku=None,
            mutate_inventory=mutate_inventory,
            sold_by_sku=sold_by_sku,
            shortfall_by_sku=shortfall_by_sku,
            batch=batch,
        )

    # Active email campaigns drive attributed orders and Klaviyo daily metrics
    for campaign in state.email_campaigns:
        activity = _campaign_activity(campaign, sim_date, rng)
        if activity is None:
            continue
        metric_row, attr_orders = activity
        attributed_rev = 0.0
        actual_orders = 0
        for _ in range(attr_orders):
            rev = _emit_order(
                state,
                sim_date,
                rng,
                skus=skus,
                weights=weights,
                segment=campaign.segment,
                channel="email",
                campaign_id=campaign.campaign_id,
                featured_sku=campaign.featured_sku,
                mutate_inventory=mutate_inventory,
                sold_by_sku=sold_by_sku,
                shortfall_by_sku=shortfall_by_sku,
                batch=batch,
            )
            if rev > 0:
                attributed_rev += rev
                actual_orders += 1
        metric_row["attributed_orders"] = actual_orders
        metric_row["attributed_revenue"] = round(attributed_rev, 2)
        batch.klaviyo_campaign_daily.append(metric_row)

    # Loop returns driven by global_return_rate and per-SKU return overrides
    for line in batch.order_lines:
        sku = str(line["sku"])
        return_rate = state.knobs.sku_return_rate_overrides.get(sku, state.knobs.global_return_rate)
        if rng.random() < return_rate:
            ret_num = state.next_return_number
            state.next_return_number += 1
            return_id = f"LOOP-{ret_num}"
            refund_amount = float(line["net_amount"])
            batch.return_headers.append(
                {
                    "return_id": return_id,
                    "order_id": str(line["order_id"]),
                    "return_date": sim_date.isoformat(),
                    "reason": rng.choice(RETURN_REASONS),
                    "refund_amount": refund_amount,
                }
            )
            batch.return_lines.append(
                {
                    "return_line_id": f"{return_id}-1",
                    "return_id": return_id,
                    "order_id": str(line["order_id"]),
                    "return_date": sim_date.isoformat(),
                    "sku": sku,
                    "quantity": int(line["quantity"]),
                    "refund_amount": refund_amount,
                }
            )

    # Daily inventory history snapshot
    incoming = _incoming_by_sku(state)
    for spec in CATALOG:
        sku = spec.sku
        batch.inventory_history.append(
            {
                "sku": sku,
                "snapshot_date": sim_date.isoformat(),
                "on_hand": state.inventory[sku].on_hand,
                "incoming": incoming.get(sku, 0),
                "received_units": received_by_sku.get(sku, 0),
                "sold_units": sold_by_sku.get(sku, 0),
                "stockout_units": shortfall_by_sku.get(sku, 0),
            }
        )

    return batch


def _product_rows(state: WorldState) -> list[JsonRow]:
    return [
        {
            "product_id": f"gid://shopify/Product/{spec.product_number}",
            "sku": spec.sku,
            "title": spec.title,
            "product_type": spec.product_type,
            "unit_price": state.inventory[spec.sku].unit_price,
            "unit_cost": state.inventory[spec.sku].unit_cost,
            "reorder_point": state.inventory[spec.sku].reorder_point,
            "lead_time_days": state.inventory[spec.sku].lead_time_days,
        }
        for spec in CATALOG
    ]


def _inventory_level_rows(state: WorldState, as_of: date) -> list[JsonRow]:
    incoming = _incoming_by_sku(state)
    return [
        {
            "sku": spec.sku,
            "as_of_date": as_of.isoformat(),
            "on_hand": state.inventory[spec.sku].on_hand,
            "reorder_point": state.inventory[spec.sku].reorder_point,
            "incoming": incoming.get(spec.sku, 0),
            "in_stock": state.inventory[spec.sku].on_hand > 0,
        }
        for spec in CATALOG
    ]


def _campaign_rows(state: WorldState) -> list[JsonRow]:
    return [
        {
            "campaign_id": c.campaign_id,
            "name": c.name,
            "segment": c.segment,
            "send_date": c.send_date.isoformat(),
            "audience_size": c.audience_size,
            "featured_sku": c.featured_sku,
        }
        for c in state.email_campaigns
    ]


def _coverage_rows(as_of: date) -> list[JsonRow]:
    stamp = datetime(as_of.year, as_of.month, as_of.day, 14, 0, 0, tzinfo=UTC).isoformat()
    return [
        {"source": source, "complete_until": stamp, "recorded_at": stamp}
        for source in COVERAGE_SOURCES
    ]


def seed_history(lake_dir: Path, state: WorldState) -> dict[str, int]:
    """Seed `state.history_days` of pre-baked history ending at `state.start_date - 1 day`."""
    first_day = state.start_date - timedelta(days=state.history_days)
    last_day = state.start_date - timedelta(days=1)

    orders: list[JsonRow] = []
    order_lines: list[JsonRow] = []
    sale_costs: list[JsonRow] = []
    inventory_history: list[JsonRow] = []
    return_headers: list[JsonRow] = []
    return_lines: list[JsonRow] = []
    klaviyo_daily: list[JsonRow] = []

    current = first_day
    while current <= last_day:
        day_batch = generate_day(state, current, mutate_inventory=False)
        orders.extend(day_batch.orders)
        order_lines.extend(day_batch.order_lines)
        sale_costs.extend(day_batch.sale_costs)
        inventory_history.extend(day_batch.inventory_history)
        return_headers.extend(day_batch.return_headers)
        return_lines.extend(day_batch.return_lines)
        klaviyo_daily.extend(day_batch.klaviyo_campaign_daily)
        current += timedelta(days=1)

    with open_lake(lake_dir) as conn:
        ensure_tables(conn)
        replace_rows(conn, "products", _product_rows(state))
        replace_rows(conn, "orders", orders)
        replace_rows(conn, "order_lines", order_lines)
        replace_rows(conn, "sale_costs", sale_costs)
        replace_rows(conn, "inventory_history", inventory_history)
        replace_rows(conn, "inventory_levels", _inventory_level_rows(state, last_day))
        replace_rows(conn, "return_headers", return_headers)
        replace_rows(conn, "return_lines", return_lines)
        replace_rows(conn, "klaviyo_campaigns", _campaign_rows(state))
        replace_rows(conn, "klaviyo_campaign_daily", klaviyo_daily)
        replace_rows(conn, "coverage", _coverage_rows(last_day))

    return {
        "history_days": state.history_days,
        "orders": len(orders),
        "order_lines": len(order_lines),
        "returns": len(return_headers),
    }


def apply_day_to_lake(lake_dir: Path, batch: DayBatch, state: WorldState) -> None:
    """Append one day's delta rows and refresh snapshot tables in DuckLake."""
    with open_lake(lake_dir) as conn:
        ensure_tables(conn)
        append_rows(conn, "orders", batch.orders)
        append_rows(conn, "order_lines", batch.order_lines)
        append_rows(conn, "sale_costs", batch.sale_costs)
        append_rows(conn, "inventory_history", batch.inventory_history)
        append_rows(conn, "return_headers", batch.return_headers)
        append_rows(conn, "return_lines", batch.return_lines)
        append_rows(conn, "klaviyo_campaign_daily", batch.klaviyo_campaign_daily)
        replace_rows(conn, "inventory_levels", _inventory_level_rows(state, batch.sim_date))
        replace_rows(conn, "klaviyo_campaigns", _campaign_rows(state))
        replace_rows(conn, "coverage", _coverage_rows(batch.sim_date))
