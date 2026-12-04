"""Loop Returns staging rows linked to Acme's Shopify orders."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING

from acme_seed.dice import Dice
from acme_seed.plans import CENT, OrderPlan
from acme_seed.rows import SHOP_ID, StagedRow, gid, timestamp

if TYPE_CHECKING:
    from collections.abc import Iterator

HANDLING_FEE = Decimal("6.00")
OPEN_WINDOW_DAYS = 5
DECEMBER = 12
LATE_DEC_EXCHANGE_DAY = 10


def _line_net_amount(plan: OrderPlan, index: int) -> Decimal:
    item = plan.items[index]
    discount = plan.discount.of(item.total) if plan.discount else Decimal(0)
    return (item.total - discount).quantize(CENT)


def _return_state(created: datetime, now: datetime, dice: Dice) -> str:
    if (now - created).days < OPEN_WINDOW_DAYS:
        return "open"
    return "cancelled" if dice.chance("cancel_return", 0.04) else "closed"


def _cash_or_credit_return(
    plan: OrderPlan, now: datetime, item_index: int, created: datetime
) -> StagedRow:
    amount = _line_net_amount(plan, item_index)
    dice = Dice(("loop_cash", plan.number))
    to_gift_card = dice.chance("gift_card_save", 0.22)
    fee = Decimal(0) if to_gift_card or not dice.chance("fee", 0.45) else HANDLING_FEE
    refund = Decimal(0) if to_gift_card else max(Decimal(0), amount - fee)
    gift_card = amount if to_gift_card else Decimal(0)
    updated = min(now, created + timedelta(days=3))
    return (
        "stg_loop_returns__headers",
        {
            "shop_id": SHOP_ID,
            "return_id": f"loop-{plan.number}-1",
            "order_id": gid("Order", plan.number),
            "return_state": _return_state(created, now, dice),
            "created_at": timestamp(created),
            "updated_at": timestamp(updated),
            "currency_code": "USD",
            "return_total_amount": str(amount),
            "refund_amount": str(refund),
            "handling_fee_amount": str(fee),
            "gift_card_amount": str(gift_card),
            "exchange_total_amount": "0.00",
            "upsell_amount": "0.00",
        },
    )


def _exchange_probability(plan: OrderPlan) -> float:
    has_apparel = any(item.product.product_type in {"Apparel", "Socks"} for item in plan.items)
    base = 0.095 if has_apparel else 0.032
    order_day = plan.created.date()
    # Holiday gifts ordered Nov-Dec generate heavier exchange volume in late Dec & January.
    if (order_day.month == DECEMBER and order_day.day >= LATE_DEC_EXCHANGE_DAY) or (
        order_day.month == 1
    ):
        return base * 1.65
    return base


def _exchange_return(plan: OrderPlan, now: datetime) -> StagedRow | None:
    dice = Dice(("loop_exchange", plan.number))
    if not dice.chance("exchange", _exchange_probability(plan)):
        return None
    wait_days = int(dice.between("delay", 5, 19))
    if plan.created.month == DECEMBER:
        wait_days += int(dice.between("holiday_delay", 6, 15))
    created = plan.created + timedelta(days=wait_days)
    if created > now:
        return None
    amount = _line_net_amount(plan, 0)
    is_gift_card = dice.chance("credit", 0.18)
    exchange_total = Decimal(0) if is_gift_card else amount
    gift_card = amount if is_gift_card else Decimal(0)
    upsell = Decimal(0)
    if not is_gift_card and dice.chance("upsell", 0.36):
        upsell = Decimal(str(round(dice.between("upsell_amt", 8, 26), 2))).quantize(CENT)
    updated = min(now, created + timedelta(days=2))
    return (
        "stg_loop_returns__headers",
        {
            "shop_id": SHOP_ID,
            "return_id": f"loop-{plan.number}-x",
            "order_id": gid("Order", plan.number),
            "return_state": _return_state(created, now, dice),
            "created_at": timestamp(created),
            "updated_at": timestamp(updated),
            "currency_code": "USD",
            "return_total_amount": str(amount),
            "refund_amount": "0.00",
            "handling_fee_amount": "0.00",
            "gift_card_amount": str(gift_card),
            "exchange_total_amount": str(exchange_total),
            "upsell_amount": str(upsell),
        },
    )


def loop_return_rows(plans: list[OrderPlan], now: datetime) -> Iterator[StagedRow]:
    """Generate Loop Returns headers covering cash refunds, store credit, and exchanges."""
    now_utc = now.astimezone(UTC)
    for plan in plans:
        if plan.channel != "web" or plan.cancelled is not None:
            continue
        if plan.returned is not None and plan.returned[0] <= now_utc:
            returned_at, return_item = plan.returned
            yield _cash_or_credit_return(plan, now_utc, return_item, returned_at)
            continue
        extra = _exchange_return(plan, now_utc)
        if extra is not None:
            yield extra
