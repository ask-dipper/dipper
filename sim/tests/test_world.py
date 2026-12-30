"""Tests for typed, bounded `world.json` schema and persistence."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError

from dipper_sim.catalog import CATALOG
from dipper_sim.world import (
    EmailCampaign,
    PurchaseOrder,
    WorldKnobs,
    default_world,
    load_world,
    save_world,
)


def test_default_world_and_roundtrip(tmp_path: Path) -> None:
    state = default_world(date(2026, 1, 1), history_days=120, seed=7)
    assert state.sim_date == date(2025, 12, 31)
    assert state.day_index == 0
    assert len(state.inventory) == len(CATALOG)

    path = tmp_path / "world.json"
    save_world(state, path)
    loaded = load_world(path)
    assert loaded == state


def test_world_knobs_reject_out_of_bounds_and_unknown_skus() -> None:
    with pytest.raises(ValidationError):
        WorldKnobs(global_demand_multiplier=9.5)

    with pytest.raises(ValidationError):
        WorldKnobs(sku_demand_multipliers={"UNKNOWN-999": 1.5})

    with pytest.raises(ValidationError):
        WorldKnobs(sku_return_rate_overrides={"ACME-102": 0.95})

    with pytest.raises(ValidationError):
        WorldKnobs(supplier_delay_days_by_sku={"ACME-102": 90})

    with pytest.raises(ValidationError):
        PurchaseOrder(
            po_id="PO-1",
            sku="ACME-102",
            quantity=0,
            ordered_date=date(2026, 1, 1),
            expected_arrival_date=date(2026, 1, 15),
        )

    with pytest.raises(ValidationError):
        EmailCampaign(
            campaign_id="CMP-1",
            name="Too strong",
            segment="vip",
            send_date=date(2026, 1, 5),
            audience_size=500,
            conversion_multiplier=9.9,
        )
