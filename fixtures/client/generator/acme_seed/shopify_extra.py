"""Shopify catalog extras, customers, discounts, inventory, and inventory history."""

from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING

from acme_seed.catalog import COLLECTIONS, GIFTS_FIRST, PRODUCTS, Product, product_collections
from acme_seed.dice import Dice
from acme_seed.places import address
from acme_seed.rows import SHOP_ID, JsonObject, StagedRow, day_bounds, gid, timestamp

if TYPE_CHECKING:
    from collections.abc import Iterator
    from zoneinfo import ZoneInfo

    from acme_seed.plans import OrderPlan

LOCATIONS: tuple[tuple[str, str, bool, str, str], ...] = (
    ("gid://shopify/Location/9001", "East Coast 3PL", True, "Newark", "NJ"),
    ("gid://shopify/Location/9002", "Brooklyn Flagship", False, "Brooklyn", "NY"),
    ("gid://shopify/Location/9003", "SoHo Pop-Up", False, "New York", "NY"),
)
OUT_OF_STOCK_NUMBERS = {104, 1005, 1018}
LOW_STOCK_NUMBERS = {101, 102, 1002, 1009, 1014}
OVERSTOCK_NUMBERS = {108, 1012, 1025, 1030, 1040}
REPEAT_ORDER_COUNT = 2
VIP_ORDER_COUNT = 4
HISTORY_PRODUCT_LIMIT = 1015
INCOMING_THRESHOLD = 25
RESTOCK_DAY = 15
RESTOCK_THRESHOLD = 40


def catalog_extra_rows(now: datetime) -> Iterator[StagedRow]:
    """Emit Pipelines 2.1.1 Shopify products, variants, collections, tags, and publications."""
    today = now.astimezone(UTC).date()
    collection_ids = {
        handle: gid("Collection", idx) for idx, (handle, _, _) in enumerate(COLLECTIONS, 1)
    }
    counts: dict[str, int] = {handle: 0 for handle, _, _ in COLLECTIONS}
    yield from _publication_rows()
    for product in PRODUCTS:
        if product.launched > today:
            continue
        product_id = gid("Product", product.number)
        launched_at = timestamp(datetime.combine(product.launched, datetime.min.time(), UTC))
        yield from _product_and_variants(product, product_id, launched_at)
        for handle in product_collections(product):
            counts[handle] += 1
            yield (
                "stg_shopify_products__collection_products",
                {
                    "shop_id": SHOP_ID,
                    "collection_id": collection_ids[handle],
                    "product_id": product_id,
                    "product_position": counts[handle],
                },
            )
    for idx, (handle, title, desc) in enumerate(COLLECTIONS, 1):
        yield (
            "stg_shopify_products__collections",
            {
                "shop_id": SHOP_ID,
                "collection_id": collection_ids[handle],
                "updated_at": timestamp(now),
                "legacy_id": str(idx),
                "title": title,
                "handle": handle,
                "description_html": desc,
                "sort_order": "BEST_SELLING",
                "is_smart": False,
                "are_rules_disjunctive": False,
                "product_count": counts[handle],
                "created_at": timestamp(datetime(2024, 11, 1, tzinfo=UTC)),
            },
        )


def _publication_rows() -> Iterator[StagedRow]:
    for idx, name in ((1, "Online Store"), (2, "Point of Sale")):
        pub_id = gid("Publication", idx)
        yield (
            "stg_shopify_products__publications",
            {
                "shop_id": SHOP_ID,
                "publication_id": pub_id,
                "name": name,
                "is_auto_publish": True,
                "supports_future_publishing": False,
                "catalog_type": "APP",
                "catalog_title": name,
                "catalog_status": "ACTIVE",
            },
        )
        yield (
            "stg_shopify_products__publication_channels",
            {
                "shop_id": SHOP_ID,
                "publication_id": pub_id,
                "channel_id": gid("Channel", idx),
                "name": name,
                "handle": name.lower().replace(" ", "-"),
            },
        )


def _vendor(product: Product) -> str:
    return "Acme House" if product.number < GIFTS_FIRST else "Acme Curated"


def _product_and_variants(product: Product, product_id: str, at: str) -> Iterator[StagedRow]:
    vendor = _vendor(product)
    yield (
        "stg_shopify_products__products",
        {
            "shop_id": SHOP_ID,
            "product_id": product_id,
            "updated_at": at,
            "legacy_id": str(product.number),
            "title": product.title,
            "handle": product.handle,
            "vendor": vendor,
            "product_type": product.product_type,
            "status": "ACTIVE",
            "created_at": at,
            "published_at": at,
            "is_gift_card": False,
            "has_only_default_variant": not product.sizes,
            "has_out_of_stock_variants": product.number in OUT_OF_STOCK_NUMBERS,
            "requires_selling_plan": False,
            "tracks_inventory": True,
            "variant_count": len(product.sizes) if product.sizes else 1,
            "min_variant_price_amount": str(product.price),
            "max_variant_price_amount": str(product.price),
            "price_currency_code": "USD",
        },
    )
    yield (
        "stg_shopify_products__product_tags",
        {
            "shop_id": SHOP_ID,
            "product_id": product_id,
            "tag_position": 0,
            "tag": vendor.lower().replace(" ", "-"),
        },
    )
    yield (
        "stg_shopify_products__product_publications",
        {
            "shop_id": SHOP_ID,
            "product_id": product_id,
            "publication_id": gid("Publication", 1),
            "is_published": True,
            "published_at": at,
        },
    )
    sizes: tuple[str | None, ...] = (
        tuple(name for name, _ in product.sizes) if product.sizes else (None,)
    )
    for position, size in enumerate(sizes, start=1):
        variant_num = product.variant(size)
        variant_id = gid("ProductVariant", variant_num)
        title = size or "Default Title"
        yield (
            "stg_shopify_products__variants",
            {
                "shop_id": SHOP_ID,
                "product_id": product_id,
                "variant_id": variant_id,
                "legacy_id": str(variant_num),
                "title": title,
                "display_name": f"{product.title} - {title}",
                "sku": product.sku(size),
                "variant_position": position,
                "price_amount": str(product.price),
                "price_currency_code": "USD",
                "is_taxable": True,
                "inventory_item_id": gid("InventoryItem", variant_num),
                "inventory_policy": "DENY",
                "is_available_for_sale": product.number not in OUT_OF_STOCK_NUMBERS,
                "requires_components": False,
                "created_at": at,
                "updated_at": at,
            },
        )
        if size is not None:
            yield (
                "stg_shopify_products__variant_options",
                {
                    "shop_id": SHOP_ID,
                    "product_id": product_id,
                    "variant_id": variant_id,
                    "option_position": 1,
                    "option_name": "Size",
                    "option_value": size,
                    "option_value_id": gid("ProductOptionValue", variant_num),
                },
            )


def discount_rows(now: datetime) -> Iterator[StagedRow]:
    """Emit Acme promotional discount definitions matching order discount codes."""
    codes: tuple[tuple[int, str, str, int, date, date], ...] = (
        (1, "HOLIDAY25", "Holiday 25% Off", 25, date(2024, 11, 1), date(2026, 12, 31)),
        (2, "WELCOME15", "Welcome 15% Off", 15, date(2024, 11, 1), date(2026, 12, 31)),
        (3, "SPRING15", "Spring Refresh 15% Off", 15, date(2025, 3, 1), date(2026, 3, 31)),
        (4, "SUMMER15", "Summer Drop 15% Off", 15, date(2025, 7, 1), date(2026, 7, 31)),
    )
    for idx, code, title, pct, start_d, end_d in codes:
        discount_id = gid("DiscountCodeNode", idx)
        start_at = timestamp(datetime.combine(start_d, datetime.min.time(), UTC))
        end_at = timestamp(datetime.combine(end_d, datetime.max.time(), UTC))
        yield (
            "stg_shopify_discounts__discounts",
            {
                "shop_id": SHOP_ID,
                "discount_id": discount_id,
                "updated_at": timestamp(now),
                "method": "CODE",
                "discount_type": "BASIC",
                "title": title,
                "created_at": start_at,
                "starts_at": start_at,
                "ends_at": end_at,
                "combines_with_order_discounts": False,
                "combines_with_product_discounts": False,
                "combines_with_shipping_discounts": True,
                "buyer_selection": "ALL",
                "applies_once_per_customer": code == "WELCOME15",
                "applies_on_one_time_purchase": True,
                "applies_on_subscription": False,
                "gets_value_type": "PERCENTAGE",
                "gets_percentage": str(pct),
            },
        )
        yield (
            "stg_shopify_discounts__discount_codes",
            {
                "shop_id": SHOP_ID,
                "code_id": gid("DiscountRedeemCode", idx),
                "discount_id": discount_id,
                "code": code,
                "created_at": start_at,
            },
        )
        yield (
            "stg_shopify_discounts__discount_classes",
            {
                "shop_id": SHOP_ID,
                "discount_id": discount_id,
                "class_position": 0,
                "discount_class": "ORDER",
            },
        )


def customer_rows(plans: list[OrderPlan]) -> Iterator[StagedRow]:
    """Emit Shopify customers, default addresses, and tags from observed ``plans``."""
    first_seen: dict[int, datetime] = {}
    last_seen: dict[int, datetime] = {}
    counts: dict[int, int] = {}
    for plan in plans:
        if plan.cancelled is not None:
            continue
        cust = plan.customer
        counts[cust] = counts.get(cust, 0) + 1
        if cust not in first_seen or plan.created < first_seen[cust]:
            first_seen[cust] = plan.created
        if cust not in last_seen or plan.created > last_seen[cust]:
            last_seen[cust] = plan.created
    for cust, order_count in sorted(counts.items()):
        cust_id = gid("Customer", cust)
        addr_id = gid("MailingAddress", cust)
        place = address(cust)
        opted_in = Dice(("customer_mktg", cust)).chance("email", 0.62)
        yield (
            "stg_shopify_customers__customers",
            {
                "shop_id": SHOP_ID,
                "customer_id": cust_id,
                "legacy_id": str(cust),
                "display_name": f"Shopper {cust}",
                "locale": "en",
                "account_state": "ENABLED",
                "default_address_id": addr_id,
                "email_address": f"shopper-{cust}@example.invalid",
                "email_marketing_state": "SUBSCRIBED" if opted_in else "NOT_SUBSCRIBED",
                "sms_marketing_state": "SUBSCRIBED" if cust % 5 == 0 else "NOT_SUBSCRIBED",
                "created_at": timestamp(first_seen[cust]),
                "updated_at": timestamp(last_seen[cust]),
                "is_email_verified": True,
                "is_data_sale_opted_out": False,
                "is_tax_exempt": False,
                "is_email_format_valid": True,
            },
        )
        yield (
            "stg_shopify_customers__addresses",
            {
                "shop_id": SHOP_ID,
                "customer_id": cust_id,
                "address_id": addr_id,
                "city": place.get("city"),
                "province_name": place.get("province"),
                "postal_code": place.get("zip"),
                "province_code": place.get("provinceCode"),
                "country_code": place.get("countryCodeV2"),
                "is_default_address": True,
            },
        )
        if order_count >= REPEAT_ORDER_COUNT:
            yield (
                "stg_shopify_customers__tags",
                {
                    "shop_id": SHOP_ID,
                    "customer_id": cust_id,
                    "tag_position": 0,
                    "tag": "vip" if order_count >= VIP_ORDER_COUNT else "repeat",
                },
            )


def _target_stock(product: Product, velocity_daily: float, dice: Dice) -> int:
    """Choose deterministic current stock levels across healthy, low, out, and overstock SKUs."""
    if product.number in OUT_OF_STOCK_NUMBERS:
        return 0
    if product.number in LOW_STOCK_NUMBERS:
        return max(2, round(velocity_daily * dice.between("low_days", 4, 10)))
    if product.number in OVERSTOCK_NUMBERS:
        return max(180, round(velocity_daily * dice.between("over_days", 140, 210)))
    return max(12, round(velocity_daily * dice.between("healthy_days", 28, 72)))


def inventory_rows(now: datetime, plans: list[OrderPlan], zone: ZoneInfo) -> Iterator[StagedRow]:
    """Emit current inventory locations/items/levels plus daily history snapshots."""
    today = now.astimezone(zone).date()
    cutoff = today - timedelta(days=30)
    units_30d: dict[int, int] = {}
    for plan in plans:
        if plan.cancelled is not None:
            continue
        if plan.created.astimezone(zone).date() >= cutoff:
            for item in plan.items:
                vid = item.product.variant(item.size)
                units_30d[vid] = units_30d.get(vid, 0) + item.quantity
    for idx, (loc_id, name, online, city, state) in enumerate(LOCATIONS, start=1):
        yield (
            "stg_shopify_inventory__locations",
            {
                "shop_id": SHOP_ID,
                "location_id": loc_id,
                "updated_at": timestamp(now),
                "legacy_id": str(9000 + idx),
                "name": name,
                "is_active": True,
                "address_verified": True,
                "created_at": timestamp(datetime(2024, 11, 1, tzinfo=UTC)),
                "fulfills_online_orders": online,
                "is_fulfillment_service": False,
                "ships_inventory": True,
                "city": city,
                "province_code": state,
                "country_code": "US",
            },
        )
    history_days = [today - timedelta(days=offset) for offset in range(90, -1, -1)]
    bounds_by_day = {d: day_bounds(d, zone, now) for d in history_days}
    now_ts = timestamp(now)
    for product in PRODUCTS:
        if product.launched > today:
            continue
        sizes: tuple[str | None, ...] = (
            tuple(name for name, _ in product.sizes) if product.sizes else (None,)
        )
        for size in sizes:
            vid = product.variant(size)
            inv_id = gid("InventoryItem", vid)
            launched_at = timestamp(datetime.combine(product.launched, datetime.min.time(), UTC))
            yield (
                "stg_shopify_inventory__inventory_items",
                {
                    "shop_id": SHOP_ID,
                    "inventory_item_id": inv_id,
                    "updated_at": now_ts,
                    "legacy_id": str(vid),
                    "variant_id": gid("ProductVariant", vid),
                    "sku": product.sku(size),
                    "tracked": True,
                    "requires_shipping": True,
                    "unit_cost_amount": str(product.cost) if product.cost is not None else None,
                    "unit_cost_currency_code": "USD",
                    "country_code_of_origin": "US",
                    "created_at": launched_at,
                },
            )
            vel = max(0.2, units_30d.get(vid, 0) / 30.0)
            dice = Dice(("inventory", vid))
            warehouse_qty = _target_stock(product, vel, dice)
            yield from _level_rows(inv_id, vid, warehouse_qty, now_ts, dice)
            if product.number < HISTORY_PRODUCT_LIMIT:
                yield from _history_rows(
                    inv_id, vid, (warehouse_qty, vel), (history_days, bounds_by_day)
                )


def _level_rows(
    inv_id: str, vid: int, warehouse_qty: int, now_ts: str, dice: Dice
) -> Iterator[StagedRow]:
    for loc_idx, (loc_id, _, online, _, _) in enumerate(LOCATIONS, start=1):
        retail_avail = 0 if warehouse_qty == 0 else max(3, warehouse_qty // 8)
        available = warehouse_qty if online else retail_avail
        committed = 0 if available == 0 else max(1, round(available * 0.04))
        incoming = (
            round(dice.between(f"incoming_{loc_idx}", 40, 120))
            if online and available < INCOMING_THRESHOLD
            else 0
        )
        yield (
            "stg_shopify_inventory__inventory_levels",
            {
                "shop_id": SHOP_ID,
                "inventory_level_id": gid("InventoryLevel", vid * 10 + loc_idx),
                "snapshot_at": now_ts,
                "updated_at": now_ts,
                "inventory_item_id": inv_id,
                "location_id": loc_id,
                "is_active": True,
                "created_at": now_ts,
                "available_quantity": available,
                "committed_quantity": committed,
                "damaged_quantity": 0,
                "incoming_quantity": incoming,
                "on_hand_quantity": available + committed,
                "quality_control_quantity": 0,
                "reserved_quantity": 0,
                "safety_stock_quantity": 10 if online else 2,
            },
        )


def _history_rows(
    inv_id: str,
    vid: int,
    stock_profile: tuple[int, float],
    calendar: tuple[list[date], dict[date, JsonObject]],
) -> Iterator[StagedRow]:
    end_qty, velocity_daily = stock_profile
    days, bounds_by_day = calendar
    units = float(end_qty)
    step_list: list[tuple[date, int, int]] = []
    for day in reversed(days):
        ending = max(0, round(units))
        sold = max(1, round(velocity_daily * (1.2 if day.weekday() in {0, 6} else 0.9)))
        restock = (
            80 if (day.day == RESTOCK_DAY and ending < RESTOCK_THRESHOLD and vid % 3 == 0) else 0
        )
        starting = max(0, ending + sold - restock)
        step_list.append((day, starting, ending))
        units = float(starting)
    for day, starting, ending in reversed(step_list):
        yield (
            "stg_shopify_inventory_history__daily_levels",
            {
                "shop_id": SHOP_ID,
                "day": day.isoformat(),
                **bounds_by_day[day],
                "inventory_item_id": inv_id,
                "location_id": LOCATIONS[0][0],
                "starting_units": starting,
                "ending_units": ending,
            },
        )
