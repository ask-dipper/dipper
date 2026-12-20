"""Shopify order, attribution, discount, fulfillment, refund, and cost rows."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

from acme_seed.places import address
from acme_seed.plans import Discount, Item, OrderPlan, order_attribution, retail_location
from acme_seed.rows import SHOP_ID, JsonObject, StagedRow, day_bounds, gid, timestamp

if TYPE_CHECKING:
    from collections.abc import Iterator

PREFIX = "stg_shopify_orders__"
DEFAULT_ZONE = ZoneInfo("America/New_York")
MAX_DISCOUNT_LINE = Decimal("0.01")


@dataclass(frozen=True)
class Agreement:
    """One Shopify sales agreement: the order itself, or a later cancellation or return."""

    number: int
    at: datetime
    items: tuple[tuple[int, Item], ...]
    shipping: Decimal
    reversal: bool
    reason: str = ""
    refund_id: str | None = None


def _events(plan: OrderPlan, now: datetime) -> Iterator[Agreement]:
    indexed = tuple(enumerate(plan.items, start=1))
    yield Agreement(plan.number * 10 + 1, plan.created, indexed, plan.shipping, reversal=False)
    if plan.cancelled is not None and plan.cancelled <= now:
        yield Agreement(plan.number * 10 + 2, plan.cancelled, indexed, plan.shipping, reversal=True)
        return
    if plan.returned is not None:
        returned_at, return_item = plan.returned
        if returned_at <= now:
            item = plan.items[return_item]
            yield Agreement(
                plan.number * 10 + 3,
                returned_at,
                ((return_item + 1, item),),
                Decimal(0),
                reversal=True,
                reason="CUSTOMER",
                refund_id=gid("Refund", plan.number * 10 + 3),
            )


def _discount(plan: OrderPlan, item: Item) -> Decimal:
    return plan.discount.of(item.total) if plan.discount else Decimal(0)


def _financial_status(plan: OrderPlan, now: datetime) -> str:
    if plan.cancelled is not None and plan.cancelled <= now:
        return "VOIDED"
    if plan.returned is not None and plan.returned[0] <= now:
        return "PARTIALLY_REFUNDED" if len(plan.items) > 1 else "REFUNDED"
    return "PAID"


def _fulfillment_status(plan: OrderPlan, now: datetime) -> str:
    if plan.cancelled is not None and plan.cancelled <= now:
        return "UNFULFILLED"
    ship_at = plan.created + timedelta(hours=18)
    return "FULFILLED" if ship_at <= now else "UNFULFILLED"


def _order(plan: OrderPlan, now: datetime, tz: ZoneInfo) -> JsonObject:
    discount = sum((_discount(plan, item) for item in plan.items), Decimal(0))
    subtotal = sum((item.total for item in plan.items), Decimal(0)) - discount
    refunded = Decimal(0)
    returned_at = (
        plan.returned[0] if plan.returned is not None and plan.returned[0] <= now else None
    )
    if plan.returned is not None and returned_at is not None:
        ret_item = plan.items[plan.returned[1]]
        refunded = ret_item.total - _discount(plan, ret_item)
    cancelled = plan.cancelled if plan.cancelled is not None and plan.cancelled <= now else None
    current_total = Decimal(0) if cancelled else (subtotal + plan.shipping - refunded)
    place = address(plan.customer) if plan.channel == "web" else {}
    store = retail_location(plan)
    local_day = plan.created.astimezone(tz).date()
    return {
        "shop_id": SHOP_ID,
        "order_id": gid("Order", plan.number),
        "order_name": f"#{plan.number}",
        "customer_id": gid("Customer", plan.customer),
        "created_at": timestamp(plan.created),
        "processed_at": timestamp(plan.created),
        "updated_at": timestamp(cancelled or returned_at or plan.created),
        "cancelled_at": timestamp(cancelled) if cancelled else None,
        "closed_at": timestamp(plan.created + timedelta(days=2))
        if plan.created + timedelta(days=2) <= now and cancelled is None
        else None,
        "ordered_at": timestamp(plan.created),
        "order_date_source": "processed_at",
        "order_date": local_day.isoformat(),
        "cancel_reason": "CUSTOMER" if cancelled else None,
        "is_test": False,
        "source_name": plan.channel,
        "retail_location_id": store[0] if store else None,
        "retail_location_name": store[1] if store else None,
        "financial_status": _financial_status(plan, now),
        "fulfillment_status": _fulfillment_status(plan, now),
        "is_tax_included": False,
        "shop_currency_code": "USD",
        "presentment_currency_code": "USD",
        "total_price_shop_amount": str(subtotal + plan.shipping),
        "total_price_presentment_amount": str(subtotal + plan.shipping),
        "current_total_price_shop_amount": str(current_total),
        "subtotal_price_shop_amount": str(subtotal),
        "original_total_price_shop_amount": str(subtotal + plan.shipping),
        "total_tax_shop_amount": "0",
        "total_shipping_price_shop_amount": str(plan.shipping),
        "total_discounts_shop_amount": str(discount),
        "total_refunded_shop_amount": str(refunded),
        "order_email": f"shopper-{plan.customer}@example.invalid",
        "shipping_address_country_code": place.get("countryCodeV2"),
        "shipping_address_province": place.get("province"),
        "shipping_address_province_code": place.get("provinceCode"),
        "shipping_address_city": place.get("city"),
        "shipping_address_zip": place.get("zip"),
        "transactions_count": 2 if refunded > 0 or cancelled else 1,
        "transactions_count_precision": "EXACT",
    }


def _line(plan: OrderPlan, index: int, *, unfulfilled: bool) -> JsonObject:
    item = plan.items[index - 1]
    product = item.product
    discount = _discount(plan, item)
    returned_idx = plan.returned[1] if plan.returned is not None else None
    return {
        "shop_id": SHOP_ID,
        "order_id": gid("Order", plan.number),
        "line_item_id": gid("LineItem", plan.number * 10 + index),
        "line_name": f"{product.title} - {item.size}" if item.size else product.title,
        "title": product.title,
        "variant_title": item.size,
        "sku": product.sku(item.size),
        "product_id": gid("Product", product.number),
        "variant_id": gid("ProductVariant", product.variant(item.size)),
        "is_gift_card": False,
        "order_line_quantity": item.quantity,
        "current_quantity": 0 if returned_idx == index - 1 else item.quantity,
        "unfulfilled_quantity": item.quantity if unfulfilled else 0,
        "non_fulfillable_quantity": 0,
        "is_shipping_required": True,
        "original_unit_price_shop_amount": str(product.price),
        "discounted_total_shop_amount": str(item.total - discount),
    }


def _sales(
    plan: OrderPlan, event: Agreement, keys: JsonObject, tz: ZoneInfo, now: datetime
) -> Iterator[StagedRow]:
    sign = -1 if event.reversal else 1
    sale_day = event.at.astimezone(tz).date()
    cost_meta = day_bounds(sale_day, tz, now)
    for index, item in event.items:
        discount = _discount(plan, item)
        sale_id = gid("Sale", event.number * 10 + index)
        yield (
            f"{PREFIX}agreement_sales",
            {
                **keys,
                "sale_id": sale_id,
                "line_item_id": gid("LineItem", plan.number * 10 + index),
                "sale_type": "ProductSale",
                "action_type": "RETURN" if event.reversal else "ORDER",
                "line_type": "PRODUCT",
                "signed_quantity": sign * item.quantity,
                "total_amount_shop_amount": str(sign * (item.total - discount)),
                "total_tax_amount_shop_amount": "0",
                "total_discount_amount_before_taxes_shop_amount": str(sign * discount),
            },
        )
        if item.product.cost is not None:
            yield (
                "stg_shopify_costs__sale_costs",
                {
                    "shop_id": SHOP_ID,
                    "day": sale_day.isoformat(),
                    **cost_meta,
                    "sale_id": sale_id,
                    "cost_amount": str(sign * item.product.cost * item.quantity),
                    "currency_code": "USD",
                },
            )
    if event.shipping > 0:
        yield (
            f"{PREFIX}agreement_sales",
            {
                **keys,
                "sale_id": gid("Sale", event.number * 10 + 9),
                "shipping_line_id": gid("ShippingLine", plan.number * 10 + 1),
                "sale_type": "ShippingLineSale",
                "action_type": "RETURN" if event.reversal else "ORDER",
                "line_type": "SHIPPING",
                "signed_quantity": sign,
                "total_amount_shop_amount": str(sign * event.shipping),
                "total_tax_amount_shop_amount": "0",
                "total_discount_amount_before_taxes_shop_amount": "0",
            },
        )


def _attribution_row(plan: OrderPlan, attr: tuple[str, str, str, str]) -> StagedRow:
    _, utm_source, utm_medium, campaign = attr
    source_type = "paid" if utm_medium in {"cpc", "paid_social"} else utm_medium
    is_returning = plan.customer != plan.number
    return (
        f"{PREFIX}order_attribution",
        {
            "shop_id": SHOP_ID,
            "order_id": gid("Order", plan.number),
            "channel_app_title": "Online Store",
            "journey_ready": True,
            "journey_customer_order_index": 2 if is_returning else 1,
            "journey_days_to_conversion": 2 if utm_medium == "paid_social" else 0,
            "journey_moments_count": 3 if utm_medium == "paid_social" else 1,
            "first_visit_source": utm_source,
            "first_visit_source_type": source_type,
            "first_visit_utm_source": utm_source,
            "first_visit_utm_medium": utm_medium,
            "first_visit_utm_campaign": campaign,
            "last_visit_source": utm_source,
            "last_visit_source_type": source_type,
            "last_visit_utm_source": utm_source,
            "last_visit_utm_medium": utm_medium,
            "last_visit_utm_campaign": campaign,
        },
    )


def _discount_rows(plan: OrderPlan, discount: Discount) -> Iterator[StagedRow]:
    order_id = gid("Order", plan.number)
    yield (
        f"{PREFIX}order_discount_codes",
        {
            "shop_id": SHOP_ID,
            "order_id": order_id,
            "discount_code": discount.code,
            "normalized_discount_code": discount.code.lower(),
        },
    )
    yield (
        f"{PREFIX}discount_applications",
        {
            "shop_id": SHOP_ID,
            "order_id": order_id,
            "application_index": 0,
            "discount_application_type": "DISCOUNT_CODE",
            "allocation_method": "ACROSS",
            "target_selection": "ALL",
            "target_type": "LINE_ITEM",
            "discount_code": discount.code,
            "discount_title": discount.code,
            "discount_value_type": "PERCENTAGE",
            "discount_value_percentage": str(discount.percent),
        },
    )
    for index, item in enumerate(plan.items, start=1):
        yield (
            f"{PREFIX}line_discount_allocations",
            {
                "shop_id": SHOP_ID,
                "order_id": order_id,
                "line_item_id": gid("LineItem", plan.number * 10 + index),
                "allocation_position": 0,
                "application_index": 0,
                "allocated_amount_shop_amount": str(discount.of(item.total)),
                "allocated_amount_shop_currency_code": "USD",
            },
        )


def _refund_and_fulfillment_rows(plan: OrderPlan, now: datetime) -> Iterator[StagedRow]:
    order_id = gid("Order", plan.number)
    if plan.shipping > 0:
        yield (
            f"{PREFIX}shipping_lines",
            {
                "shop_id": SHOP_ID,
                "order_id": order_id,
                "shipping_line_id": gid("ShippingLine", plan.number * 10 + 1),
                "shipping_title": "Standard Shipping",
                "shipping_code": "STANDARD",
                "shipping_source": "shopify",
                "is_removed": False,
                "original_price_shop_amount": str(plan.shipping),
                "original_price_shop_currency_code": "USD",
                "discounted_price_shop_amount": str(plan.shipping),
                "discounted_price_shop_currency_code": "USD",
            },
        )
    if plan.cancelled is not None and plan.cancelled <= now:
        return
    ship_at = plan.created + timedelta(hours=18)
    if ship_at <= now:
        fulfillment_id = gid("Fulfillment", plan.number * 10 + 1)
        total_qty = sum(item.quantity for item in plan.items)
        yield (
            f"{PREFIX}fulfillments",
            {
                "shop_id": SHOP_ID,
                "order_id": order_id,
                "fulfillment_id": fulfillment_id,
                "fulfillment_name": f"#{plan.number}-F1",
                "fulfillment_status": "SUCCESS",
                "display_status": "DELIVERED",
                "created_at": timestamp(ship_at),
                "updated_at": timestamp(ship_at),
                "delivered_at": timestamp(min(now, ship_at + timedelta(days=3))),
                "total_quantity": total_qty,
                "service_name": "Standard Ground",
            },
        )
        for index, item in enumerate(plan.items, start=1):
            yield (
                f"{PREFIX}fulfillment_lines",
                {
                    "shop_id": SHOP_ID,
                    "order_id": order_id,
                    "fulfillment_id": fulfillment_id,
                    "fulfillment_line_item_id": gid(
                        "FulfillmentLineItem", plan.number * 10 + index
                    ),
                    "line_item_id": gid("LineItem", plan.number * 10 + index),
                    "quantity": item.quantity,
                },
            )
    if plan.returned is not None and plan.returned[0] <= now:
        returned_at, return_item = plan.returned
        item = plan.items[return_item]
        amount = item.total - _discount(plan, item)
        refund_id = gid("Refund", plan.number * 10 + 3)
        yield (
            f"{PREFIX}refunds",
            {
                "shop_id": SHOP_ID,
                "order_id": order_id,
                "refund_id": refund_id,
                "created_at": timestamp(returned_at),
                "updated_at": timestamp(returned_at),
                "processed_at": timestamp(returned_at),
                "shop_currency_code": "USD",
                "presentment_currency_code": "USD",
                "total_refunded_shop_amount": str(amount),
                "total_refunded_presentment_amount": str(amount),
            },
        )
        yield (
            f"{PREFIX}refund_lines",
            {
                "shop_id": SHOP_ID,
                "order_id": order_id,
                "refund_id": refund_id,
                "refund_line_item_id": gid("RefundLineItem", plan.number * 10 + 3),
                "line_item_id": gid("LineItem", plan.number * 10 + return_item + 1),
                "refunded_quantity": item.quantity,
                "subtotal_shop_amount": str(amount),
                "subtotal_shop_currency_code": "USD",
            },
        )


def order_rows(plan: OrderPlan, now: datetime, zone: ZoneInfo | None = None) -> Iterator[StagedRow]:
    """Every staging row one ``OrderPlan`` puts in the lake as of ``now``."""
    tz = zone or DEFAULT_ZONE
    now_utc = now.astimezone(UTC)
    unfulfilled = (plan.created + timedelta(hours=18)) > now_utc
    yield (f"{PREFIX}orders", _order(plan, now_utc, tz))
    for index in range(1, len(plan.items) + 1):
        yield (f"{PREFIX}order_lines", _line(plan, index, unfulfilled=unfulfilled))
    attr = order_attribution(plan)
    if attr is not None:
        yield _attribution_row(plan, attr)
    if plan.discount is not None:
        yield from _discount_rows(plan, plan.discount)
    yield (
        f"{PREFIX}order_tags",
        {
            "shop_id": SHOP_ID,
            "order_id": gid("Order", plan.number),
            "tag": plan.channel,
            "normalized_tag": plan.channel,
        },
    )
    yield from _refund_and_fulfillment_rows(plan, now_utc)
    for event in _events(plan, now_utc):
        keys: JsonObject = {
            "shop_id": SHOP_ID,
            "order_id": gid("Order", plan.number),
            "agreement_id": gid("SalesAgreement", event.number),
        }
        yield (
            f"{PREFIX}agreements",
            {
                **keys,
                "happened_at": timestamp(event.at),
                "agreement_type": "RefundAgreement" if event.reversal else "OrderAgreement",
                "reason": event.reason,
                "refund_id": event.refund_id,
            },
        )
        yield from _sales(plan, event, keys, tz, now_utc)
