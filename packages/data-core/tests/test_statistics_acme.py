"""Known answers planted in Acme's real generator, not inputs made up by the agent."""

from collections import defaultdict
from datetime import date, timedelta
from typing import TYPE_CHECKING

from acme_seed.load import ZONE
from acme_seed.plans import (
    BUDGET_END,
    BUDGET_FIRST,
    PREMIUM_END,
    PREMIUM_FIRST,
    day_plans,
    orders_on,
)
from dipper_data_core.statistics import analyze
from dipper_data_core.statistics.common import numbers
from dipper_data_core.statistics.schema import Request, Row

if TYPE_CHECKING:
    from acme_seed.plans import OrderPlan


def test_acmes_growth_and_black_friday_spike() -> None:
    start = date(2025, 1, 1)
    rows: list[Row] = [{"orders": orders_on(start + timedelta(days=n))} for n in range(365)]
    trend = analyze(Request(method="trend", rows=rows, value="orders", seasons=[7]))
    assert trend.strength.value is not None
    assert trend.strength.value > 0
    unusual = analyze(Request(method="anomaly", rows=rows, value="orders", seasons=[7]))
    friday = (date(2025, 11, 28) - start).days
    assert unusual.table.rows[friday]["unusual"] is True
    comparison = analyze(
        Request(method="compare", rows=rows[-30:], baseline=rows[:30], value="orders")
    )
    assert comparison.strength.value is not None
    assert comparison.strength.value > 0


def _customer_rows() -> dict[int, Row]:
    """Every 2025 customer's traits, as the customer mart would give them."""
    customers: defaultdict[int, list[OrderPlan]] = defaultdict(list)
    for n in range(365):
        for plan in day_plans(date(2025, 1, 1) + timedelta(days=n), ZONE):
            if plan.cancelled is None:
                customers[plan.customer].append(plan)
    return {
        customer: {
            "order_count": len(plans),
            "average_order_value": float(
                sum(sum(item.total for item in plan.items) for plan in plans) / len(plans)
            ),
            "first_order_channel": plans[0].channel,
        }
        for customer, plans in customers.items()
    }


TRAITS = ["order_count", "average_order_value", "first_order_channel"]


def test_acmes_premium_customers_stand_apart_from_every_other_customer() -> None:
    customers = _customer_rows()
    premium = [
        row for customer, row in customers.items() if PREMIUM_FIRST <= customer < PREMIUM_END
    ]
    budget = [row for customer, row in customers.items() if BUDGET_FIRST <= customer < BUDGET_END]
    assert (len(premium), len(budget)) == (60, 60)
    clustered = analyze(Request(method="cluster", rows=list(customers.values()), traits=TRAITS))
    groups = {row["customers"]: str(row["description"]) for row in clustered.table.rows}
    # The frequent, high-spending web buyers are a group of their own among thousands of others.
    assert "order count" in groups[60]
    assert "average order value 282 " in groups[60]
    # The budget in-store buyers are in another group, with the other in-store buyers.
    in_store = next(text for text in groups.values() if "100% first order channel pos " in text)
    assert in_store != groups[60]
    assert {row["first_order_channel"] for row in budget} == {"pos"}
    assert numbers(budget, "order_count").max() < numbers(premium, "order_count").min()


def test_acmes_web_buyers_differ_from_in_store_buyers_by_what_they_spend() -> None:
    drivers = analyze(
        Request(
            method="drivers",
            rows=list(_customer_rows().values()),
            traits=TRAITS,
            group="first_order_channel",
            group_value="web",
        )
    )
    assert drivers.table.rows[0]["trait"] == "average_order_value"
    assert drivers.confidence.label == "Clear difference"
