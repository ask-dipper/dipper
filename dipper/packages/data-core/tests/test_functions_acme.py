"""Known answers planted in Acme's real generator, not inputs made up for the functions."""

from collections import defaultdict
from datetime import date
from typing import TYPE_CHECKING

import pandas as pd
import pytest
from acme_seed.plans import BUDGET_END, BUDGET_FIRST, PREMIUM_END, PREMIUM_FIRST, orders_on
from acme_test_data import plans_from
from function_runs import at, num, stats

if TYPE_CHECKING:
    from acme_seed.plans import OrderPlan


def test_acmes_growth_and_black_friday_spike() -> None:
    days = pd.date_range("2025-01-01", periods=365, freq="D")
    frame = pd.DataFrame({"day": days, "orders": [orders_on(day.date()) for day in days]})
    trends = stats("trend", frame, value="orders", time="day").table("trends")
    assert at(trends, "direction", group="All") == "Growing"
    points = stats("anomaly", frame, value="orders", time="day").table("points")
    assert at(points, "unusual", day=pd.Timestamp("2025-11-28")) is True


@pytest.fixture(scope="module")
def customers() -> pd.DataFrame:
    """Every 2025 customer's traits, as the customer mart would give them."""
    found: defaultdict[int, list[OrderPlan]] = defaultdict(list)
    for plan in plans_from(date(2025, 1, 1), date(2025, 12, 31)):
        if plan.cancelled is None:
            found[plan.customer].append(plan)
    return pd.DataFrame(
        [
            {
                "customer": customer,
                "order_count": len(plans),
                "average_order_value": float(
                    sum(sum(item.total for item in plan.items) for plan in plans) / len(plans)
                ),
                "first_order_channel": plans[0].channel,
            }
            for customer, plans in found.items()
        ]
    )


TRAITS = ["order_count", "average_order_value", "first_order_channel"]


def test_acmes_premium_customers_are_a_cluster_of_their_own(customers: pd.DataFrame) -> None:
    result = stats("cluster", customers, columns=TRAITS)
    rows = result.table("rows")
    premium = rows.loc[rows["customer"].between(PREMIUM_FIRST, PREMIUM_END - 1), "cluster"]
    budget = rows.loc[rows["customer"].between(BUDGET_FIRST, BUDGET_END - 1), "cluster"]
    assert (len(premium), len(budget)) == (60, 60)
    assert len(set(premium)) == 1
    clusters = result.table("clusters")
    name = str(premium.iloc[0])
    # The frequent, high-spending web buyers stand apart among thousands of others.
    assert num(clusters, "size", cluster=name) == 60
    assert num(clusters, "order_count", cluster=name) > 10
    assert name not in set(budget)


def test_acmes_web_buyers_differ_by_what_they_spend(customers: pd.DataFrame) -> None:
    asked = {"group": "first_order_channel", "traits": TRAITS, "only": "web"}
    traits = stats("explain_difference", customers, **asked).table("traits")
    assert traits["trait"].iloc[0] == "average_order_value"
    assert bool(traits["clear"].iloc[0])
