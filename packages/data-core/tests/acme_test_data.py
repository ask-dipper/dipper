"""Read fixture values in assertions."""

from datetime import datetime
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from acme_seed.rows import JsonObject


def at(value: str) -> datetime:
    """Parse an ISO instant."""
    return datetime.fromisoformat(value)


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
