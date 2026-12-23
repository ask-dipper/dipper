"""Read fixture values in assertions."""

from datetime import datetime
from typing import TYPE_CHECKING

from acme_seed.plans import day_plans
from acme_seed.rows import days

if TYPE_CHECKING:
    from datetime import date

    from acme_seed.plans import OrderPlan
    from acme_seed.rows import JsonObject


def at(value: str) -> datetime:
    """Parse an ISO instant."""
    return datetime.fromisoformat(value)


def plans_from(first: date, last: date) -> list[OrderPlan]:
    """Every order placed from ``first`` through ``last``."""
    return [plan for day in days(first, last) for plan in day_plans(day)]


def required_int(row: JsonObject, key: str) -> int:
    """Read a count from a fixture row."""
    value = row[key]
    if not isinstance(value, int):
        raise TypeError(key)
    return value


def required_str(row: JsonObject, key: str) -> str:
    """Read text from a fixture row."""
    value = row[key]
    if not isinstance(value, str):
        raise TypeError(key)
    return value
