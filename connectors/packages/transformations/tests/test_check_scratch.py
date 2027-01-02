from datetime import UTC, datetime, timedelta

from analytics_transformations.check_scratch import (
    Checks,
    EndedCheck,
    judge,
    namespaces,
)

NOW = datetime(2027, 1, 2, 12, tzinfo=UTC)
ORDERS = "production_check_orders"


def _ended(hours: float, *, finished: bool = True) -> EndedCheck:
    status = "SUCCESS" if finished else "CANCELED"
    return EndedCheck(
        "run", "orders", status, NOW - timedelta(hours=hours), finished=finished
    )


def _state(checks: Checks) -> str:
    return judge(ORDERS, (), checks, NOW).state


def test_only_the_environments_own_check_schemas_are_grouped() -> None:
    schemas = [
        "production_marts",
        "production_check_orders_marts",
        "production_check_orders_test_failures",
        "production_check_orders_marts_staging",
        "production_check_orders_backup",
        "production_check_marts",
        "staging_check_orders_marts",
        "raw_check_orders",
    ]
    assert namespaces(schemas, "production") == {
        ORDERS: (
            "production_check_orders_marts",
            "production_check_orders_test_failures",
        ),
        "production_check_orders_marts": ("production_check_orders_marts_staging",),
    }


def test_a_finished_check_stays_a_day() -> None:
    assert _state(Checks(ended={ORDERS: [_ended(23)]})) == "recent"
    assert _state(Checks(ended={ORDERS: [_ended(24)]})) == "expired"


def test_a_check_cut_off_leaves_nothing_to_wait_for() -> None:
    assert _state(Checks(ended={ORDERS: [_ended(0, finished=False)]})) == "expired"


def test_a_check_canceled_in_the_queue_leaves_the_build_before_it() -> None:
    checks = Checks(ended={ORDERS: [_ended(1, finished=False), _ended(5)]})
    assert _state(checks) == "recent"


def test_a_check_in_progress_and_a_kept_one_stay_however_old() -> None:
    old = {ORDERS: [_ended(1000)]}
    assert _state(Checks(frozenset({ORDERS}), old)) == "active"
    later, earlier = NOW + timedelta(days=1), NOW - timedelta(days=1)
    assert _state(Checks(ended=old, kept={ORDERS: later})) == "kept"
    assert _state(Checks(ended=old, kept={ORDERS: earlier})) == "expired"


def test_a_build_no_check_here_made_is_nobodys_to_drop() -> None:
    assert _state(Checks(ended={"production_check_returns": [_ended(99)]})) == (
        "unmatched"
    )
