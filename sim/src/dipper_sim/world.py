"""Typed, bounded world state (`world.json`) for the closed-loop simulation."""

from __future__ import annotations

import os
from datetime import date, timedelta
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from dipper_sim.catalog import CATALOG, CATALOG_BY_SKU, SEGMENTS


class SkuState(BaseModel):
    """Inventory and supply parameters for one SKU."""

    model_config = ConfigDict(extra="forbid")

    sku: str
    on_hand: int = Field(ge=0, le=1_000_000)
    reorder_point: int = Field(ge=0, le=100_000)
    lead_time_days: int = Field(ge=1, le=90)
    unit_cost: float = Field(gt=0.0, le=10_000.0)
    unit_price: float = Field(gt=0.0, le=50_000.0)


class PurchaseOrder(BaseModel):
    """An open or received supplier purchase order."""

    model_config = ConfigDict(extra="forbid")

    po_id: str = Field(min_length=1, max_length=64)
    sku: str
    quantity: int = Field(ge=1, le=100_000)
    ordered_date: date
    expected_arrival_date: date
    delay_days: int = Field(default=0, ge=0, le=45)
    status: Literal["open", "received", "cancelled"] = "open"
    received_date: date | None = None

    @property
    def effective_arrival_date(self) -> date:
        """Arrival date including any supplier delay override."""
        return self.expected_arrival_date + timedelta(days=self.delay_days)


class SegmentState(BaseModel):
    """A customer segment available for Klaviyo campaigns."""

    model_config = ConfigDict(extra="forbid")

    segment_id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    member_count: int = Field(ge=10, le=500_000)
    featured_sku: str | None = None


class EmailCampaign(BaseModel):
    """An email campaign sent to a customer segment, driving bounded lift over 7 days."""

    model_config = ConfigDict(extra="forbid")

    campaign_id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    segment: str = Field(min_length=1, max_length=64)
    send_date: date
    audience_size: int = Field(ge=10, le=500_000)
    featured_sku: str | None = None
    open_rate: float = Field(default=0.32, ge=0.02, le=0.85)
    click_rate: float = Field(default=0.055, ge=0.002, le=0.35)
    conversion_multiplier: float = Field(default=1.0, ge=0.25, le=4.0)
    unsubscribe_rate: float = Field(default=0.004, ge=0.0, le=0.15)


class WorldKnobs(BaseModel):
    """Bounded levers the Outer-Loop DM can adjust between simulated days."""

    model_config = ConfigDict(extra="forbid")

    global_demand_multiplier: float = Field(default=1.0, ge=0.4, le=3.0)
    sku_demand_multipliers: dict[str, float] = Field(default_factory=dict)
    global_return_rate: float = Field(default=0.09, ge=0.01, le=0.5)
    sku_return_rate_overrides: dict[str, float] = Field(default_factory=dict)
    cogs_multiplier: float = Field(default=1.0, ge=0.6, le=2.0)
    discount_rate: float = Field(default=0.06, ge=0.0, le=0.5)
    supplier_delay_days_by_sku: dict[str, int] = Field(default_factory=dict)

    @field_validator("sku_demand_multipliers")
    @classmethod
    def _check_sku_demand(cls, values: dict[str, float]) -> dict[str, float]:
        for sku, mult in values.items():
            if sku not in CATALOG_BY_SKU:
                raise ValueError(f"Unknown SKU in sku_demand_multipliers: {sku}")
            if not 0.2 <= mult <= 4.0:
                raise ValueError(f"Demand multiplier for {sku} must be in [0.2, 4.0], got {mult}")
        return values

    @field_validator("sku_return_rate_overrides")
    @classmethod
    def _check_sku_returns(cls, values: dict[str, float]) -> dict[str, float]:
        for sku, rate in values.items():
            if sku not in CATALOG_BY_SKU:
                raise ValueError(f"Unknown SKU in sku_return_rate_overrides: {sku}")
            if not 0.0 <= rate <= 0.65:
                raise ValueError(f"Return rate for {sku} must be in [0.0, 0.65], got {rate}")
        return values

    @field_validator("supplier_delay_days_by_sku")
    @classmethod
    def _check_supplier_delays(cls, values: dict[str, int]) -> dict[str, int]:
        for sku, days in values.items():
            if sku not in CATALOG_BY_SKU:
                raise ValueError(f"Unknown SKU in supplier_delay_days_by_sku: {sku}")
            if not 0 <= days <= 45:
                raise ValueError(f"Supplier delay for {sku} must be in [0, 45] days, got {days}")
        return values


class WorldState(BaseModel):
    """Complete serializable state of the simulated business (`world.json`)."""

    model_config = ConfigDict(extra="forbid")

    seed: int = Field(default=42, ge=1)
    start_date: date
    history_days: int = Field(default=150, ge=30, le=730)
    day_index: int = Field(default=0, ge=0, le=365)
    sim_date: date
    next_order_number: int = Field(default=100_000, ge=1)
    next_return_number: int = Field(default=50_000, ge=1)
    inventory: dict[str, SkuState]
    segments: dict[str, SegmentState] = Field(default_factory=dict)
    open_pos: list[PurchaseOrder] = Field(default_factory=list)
    email_campaigns: list[EmailCampaign] = Field(default_factory=list)
    knobs: WorldKnobs = Field(default_factory=WorldKnobs)


def default_world(
    start_date: date,
    *,
    history_days: int = 150,
    seed: int = 42,
) -> WorldState:
    """Create the initial Day 0 world state before the first simulated tick."""
    inventory = {
        spec.sku: SkuState(
            sku=spec.sku,
            on_hand=spec.initial_on_hand,
            reorder_point=spec.reorder_point,
            lead_time_days=spec.lead_time_days,
            unit_cost=float(spec.unit_cost),
            unit_price=float(spec.unit_price),
        )
        for spec in CATALOG
    }
    segments = {
        seg_id: SegmentState(
            segment_id=seg_id,
            name=seg_id.replace("_", " ").title(),
            description=f"Default {seg_id} customer segment",
            member_count=count,
        )
        for seg_id, count in SEGMENTS.items()
    }
    return WorldState(
        seed=seed,
        start_date=start_date,
        history_days=history_days,
        day_index=0,
        sim_date=start_date - timedelta(days=1),
        inventory=inventory,
        segments=segments,
    )


def load_world(path: Path) -> WorldState:
    """Load and validate `world.json`."""
    return WorldState.model_validate_json(path.read_text(encoding="utf8"))


def save_world(state: WorldState, path: Path) -> None:
    """Atomically write `world.json` to disk."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(f"{state.model_dump_json(indent=2)}\n", encoding="utf8")
    os.replace(tmp, path)
