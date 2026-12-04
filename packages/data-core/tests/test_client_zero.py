"""Acme's synthetic orders and sessions, written directly to published staging shapes."""

from collections import Counter
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING

from acme_seed.load import FIRST_DAY, ZONE, open_lake, seed
from acme_seed.orders import order_rows
from acme_seed.plans import black_friday, day_plans, orders_on
from acme_seed.sessions import acme_sessions
from acme_test_data import at, required_int, required_str

if TYPE_CHECKING:
    from pathlib import Path

    from acme_seed.plans import OrderPlan
    from acme_seed.rows import JsonObject


def plans_from(first: date, last: date) -> list[OrderPlan]:
    """Every order placed from ``first`` through ``last``."""
    days = (last - first).days + 1
    return [plan for n in range(days) for plan in day_plans(first + timedelta(n), ZONE)]


def test_returns_only_appear_after_they_happen() -> None:
    plan = next(plan for plan in day_plans(date(2025, 1, 2), ZONE) if plan.returned)
    assert plan.returned is not None
    returned = plan.returned[0]
    earlier = list(order_rows(plan, returned - timedelta(seconds=1)))
    later = list(order_rows(plan, returned))
    assert not any(row.get("action_type") == "RETURN" for _, row in earlier)
    assert any(row.get("action_type") == "RETURN" for _, row in later)


def test_a_year_of_orders_has_the_shape_the_generator_describes() -> None:
    plans = plans_from(date(2025, 1, 1), date(2025, 12, 31))
    web = [plan for plan in plans if plan.channel == "web"]
    assert 0.09 < sum(plan.returned is not None for plan in web) / len(web) < 0.11
    assert 0.015 < sum(plan.cancelled is not None for plan in plans) / len(plans) < 0.025
    friday = black_friday(2025)
    assert friday == date(2025, 11, 28)
    cyber_weekend = sum(orders_on(friday + timedelta(n)) for n in range(4)) / 4
    assert cyber_weekend > 3 * len(plans) / 365


def test_each_seed_replaces_staging_and_updates_coverage(tmp_path: Path) -> None:
    first = at("2024-11-02T06:00:00Z")
    next_day = first + timedelta(days=1)
    seed(tmp_path, first)
    seed(tmp_path, next_day)
    placed = [plan for plan in plans_from(FIRST_DAY, next_day.date()) if plan.created <= next_day]
    with open_lake(tmp_path, read_only=True) as conn:
        stored = conn.execute(
            "select count(*), count(distinct order_id)"
            " from lake.acme_staging.stg_shopify_orders__orders"
        ).fetchone()
        assert stored == (len(placed), len(placed))
        coverage = conn.execute(
            "select complete_until from lake.pipelines.coverage where source = 'shopify_orders'"
        ).fetchone()
        assert coverage == (next_day,)
        sources = conn.execute("select count(*) from lake.pipelines.coverage").fetchone()
        assert sources == (15,)
        checkouts = conn.execute(
            "select sum(sessions_that_completed_checkout)"
            " from lake.acme_staging.stg_shopify_sessions__sessions"
        ).fetchone()
        assert checkouts == (sum(plan.channel == "web" for plan in placed),)


def test_each_hours_completed_checkouts_are_its_web_orders() -> None:
    day = date(2025, 3, 4)
    rows = acme_sessions(day, ZONE, at("2025-04-01T00:00:00Z"))
    web = Counter(
        plan.created.replace(minute=0, second=0).astimezone(UTC)
        for plan in day_plans(day, ZONE)
        if plan.channel == "web"
    )
    completed = Counter[datetime]()
    for row in rows:
        completed[at(required_str(row, "hour_started_at")).replace(tzinfo=UTC)] += required_int(
            row, "sessions_that_completed_checkout"
        )
    assert +completed == web


def test_sessions_convert_like_a_store_and_more_over_cyber_weekend() -> None:
    def conversion(day: date) -> float:
        rows = acme_sessions(day, ZONE, at("2026-01-01T00:00:00Z"))
        people = [row for row in rows if row["is_bot"] is False]
        done = sum(required_int(row, "sessions_that_completed_checkout") for row in people)
        return done / sum(required_int(row, "sessions") for row in people)

    assert 0.02 < conversion(date(2025, 3, 4)) < 0.03
    assert 0.03 < conversion(black_friday(2025)) < 0.045


def test_a_days_sessions_grow_as_its_hours_pass() -> None:
    day = date(2025, 3, 4)
    midday = acme_sessions(day, ZONE, at("2025-03-04T17:30:00Z"))
    whole = acme_sessions(day, ZONE, at("2025-03-06T00:00:00Z"))

    assert max(
        at(required_str(row, "hour_started_at")).replace(tzinfo=UTC) for row in midday
    ) == at("2025-03-04T17:00:00Z")
    assert 0 < total(midday) < total(whole)


def total(rows: list[JsonObject]) -> int:
    return sum(required_int(row, "sessions") for row in rows)
