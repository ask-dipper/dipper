"""Deterministic product catalog and customer segments for the simulation."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class ProductSpec:
    """One SKU in the simulated store (aligned with Acme's house line)."""

    sku: str
    product_number: int
    title: str
    product_type: str
    unit_price: Decimal
    unit_cost: Decimal
    base_weight: float
    initial_on_hand: int
    reorder_point: int
    lead_time_days: int
    seasons: tuple[float, ...] = (1.0,) * 12


WINTER = (1.3, 1.1, 0.9, 0.7, 0.6, 0.5, 0.5, 0.6, 0.9, 1.2, 1.5, 2.2)
FLAT = (1.0,) * 12

CATALOG: tuple[ProductSpec, ...] = (
    ProductSpec(
        sku="ACME-101",
        product_number=101,
        title="Everyday Tee",
        product_type="Apparel",
        unit_price=Decimal("28.00"),
        unit_cost=Decimal("9.10"),
        base_weight=0.22,
        initial_on_hand=420,
        reorder_point=120,
        lead_time_days=14,
        seasons=FLAT,
    ),
    ProductSpec(
        sku="ACME-102",
        product_number=102,
        title="Weekend Hoodie",
        product_type="Apparel",
        unit_price=Decimal("68.00"),
        unit_cost=Decimal("24.50"),
        base_weight=0.14,
        initial_on_hand=260,
        reorder_point=80,
        lead_time_days=18,
        seasons=WINTER,
    ),
    ProductSpec(
        sku="ACME-103",
        product_number=103,
        title="Canvas Tote",
        product_type="Bags",
        unit_price=Decimal("24.00"),
        unit_cost=Decimal("6.80"),
        base_weight=0.12,
        initial_on_hand=310,
        reorder_point=90,
        lead_time_days=12,
        seasons=FLAT,
    ),
    ProductSpec(
        sku="ACME-104",
        product_number=104,
        title="Wool Socks",
        product_type="Apparel",
        unit_price=Decimal("18.00"),
        unit_cost=Decimal("4.20"),
        base_weight=0.16,
        initial_on_hand=380,
        reorder_point=100,
        lead_time_days=10,
        seasons=WINTER,
    ),
    ProductSpec(
        sku="ACME-105",
        product_number=105,
        title="Stoneware Mug",
        product_type="Tableware",
        unit_price=Decimal("22.00"),
        unit_cost=Decimal("7.40"),
        base_weight=0.11,
        initial_on_hand=290,
        reorder_point=80,
        lead_time_days=16,
        seasons=FLAT,
    ),
    ProductSpec(
        sku="ACME-106",
        product_number=106,
        title="Linen Throw",
        product_type="Home Decor",
        unit_price=Decimal("94.00"),
        unit_cost=Decimal("38.00"),
        base_weight=0.07,
        initial_on_hand=150,
        reorder_point=45,
        lead_time_days=21,
        seasons=WINTER,
    ),
    ProductSpec(
        sku="ACME-107",
        product_number=107,
        title="Cedar Candle",
        product_type="Candles & Lighting",
        unit_price=Decimal("32.00"),
        unit_cost=Decimal("8.90"),
        base_weight=0.09,
        initial_on_hand=240,
        reorder_point=70,
        lead_time_days=14,
        seasons=FLAT,
    ),
    ProductSpec(
        sku="ACME-108",
        product_number=108,
        title="Field Notebook",
        product_type="Stationery",
        unit_price=Decimal("14.00"),
        unit_cost=Decimal("3.60"),
        base_weight=0.06,
        initial_on_hand=340,
        reorder_point=85,
        lead_time_days=10,
        seasons=FLAT,
    ),
    ProductSpec(
        sku="ACME-109",
        product_number=109,
        title="Art Print",
        product_type="Home Decor",
        unit_price=Decimal("45.00"),
        unit_cost=Decimal("12.00"),
        base_weight=0.03,
        initial_on_hand=120,
        reorder_point=30,
        lead_time_days=12,
        seasons=FLAT,
    ),
)

CATALOG_BY_SKU: dict[str, ProductSpec] = {item.sku: item for item in CATALOG}

SEGMENTS: dict[str, int] = {
    "vip": 450,
    "repeat": 1800,
    "new": 2600,
    "lapsed": 1400,
}
