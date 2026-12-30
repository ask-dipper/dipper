"""``dbt.model_refresh``: when a stored model of the client's dbt project is
due, for a model that should not build after every load it reads (ADR 0123).

A rule never changes what a model reads. ``after`` names the loads whose
scheduled refresh makes it due: one, or several that must all succeed for the
same reporting date. ``at`` names a time of day instead. A model with neither
is Automatic: it builds after any load it reads, as every model without an
entry does. ``max_age_hours`` says how old its data may get, which checks a
rule and never triggers a build.
"""

import re
from dataclasses import dataclass
from datetime import time
from typing import cast

from analytics_client_config.calendars import AT
from analytics_client_config.reader import Reader
from analytics_client_config.schema import Schema, object_schema, text_schema

SETTING = "model_refresh"
MOST_LOADS = 32
MOST_HOURS = 24 * 366
MOST_DAYS = 3650
EVERY_DAY = tuple(range(1, 8))
_KEYS = ("after", "at", "weekdays", "max_age_hours", "reread_days")
# dbt resolves a model by this name, which is also its relation's.
MODEL = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
JOB = re.compile(r"[a-zA-Z0-9_]+")


@dataclass(frozen=True)
class AfterLoads:
    """Due once each of these loads' scheduled refresh has succeeded."""

    jobs: tuple[str, ...]


@dataclass(frozen=True)
class AtTime:
    """Due at a time of day on these ISO weekdays, in the reporting time zone."""

    at: time
    weekdays: tuple[int, ...] = EVERY_DAY


@dataclass(frozen=True)
class ModelRefresh:
    """One model's entry. ``trigger`` is None for Automatic."""

    trigger: AfterLoads | AtTime | None
    max_age_hours: int | None = None
    # How many days of changed rows an ordinary build of an incremental model
    # reads again, which only the person who knows its SQL can say.
    reread_days: int | None = None


def _after(reader: Reader) -> AfterLoads:
    raw = reader.raw("after")
    if not isinstance(raw, list):
        raise reader.error("must be a list of load jobs", "after")
    items = cast(list[object], raw)
    if not 1 <= len(items) <= MOST_LOADS:
        raise reader.error(f"needs 1 to {MOST_LOADS} loads", "after")
    jobs: list[str] = []
    for name in items:
        if not isinstance(name, str) or not JOB.fullmatch(name) or name in jobs:
            raise reader.error("use distinct load job names", "after")
        jobs.append(name)
    return AfterLoads(tuple(jobs))


def _weekdays(reader: Reader) -> tuple[int, ...]:
    if not reader.has("weekdays"):
        return EVERY_DAY
    raw = reader.raw("weekdays")
    days = cast(list[object], raw) if isinstance(raw, list) else []
    found = [day for day in days if type(day) is int and 1 <= day <= 7]
    if not found or len(found) != len(days) or len(set(found)) != len(found):
        raise reader.error("use distinct days from 1 (Monday) to 7", "weekdays")
    return tuple(sorted(found))


def _at(reader: Reader) -> AtTime:
    if not isinstance(reader.raw("at"), str):
        raise reader.error('must be a quoted time of day, such as "06:00"', "at")
    return AtTime(time.fromisoformat(reader.text("at", AT)), _weekdays(reader))


def _trigger(reader: Reader) -> AfterLoads | AtTime | None:
    if reader.has("after") and reader.has("at"):
        raise reader.error("takes after or at, not both")
    if reader.has("weekdays") and not reader.has("at"):
        raise reader.error("needs at, the time of day it is due", "weekdays")
    if reader.has("after"):
        return _after(reader)
    return _at(reader) if reader.has("at") else None


def _whole(reader: Reader, key: str, most: int) -> int | None:
    if not reader.has(key):
        return None
    value = reader.integer(key, 1, 1)
    if value > most:
        raise reader.error(f"must be at most {most}", key)
    return value


def _entry(reader: Reader) -> ModelRefresh:
    reader.only(*_KEYS)
    if not reader.values:
        raise reader.error("needs after, at or max_age_hours; remove it for Automatic")
    trigger = _trigger(reader)
    reread = _whole(reader, "reread_days", MOST_DAYS)
    if reread is not None and trigger is None:
        raise reader.error("needs after or at", "reread_days")
    return ModelRefresh(trigger, _whole(reader, "max_age_hours", MOST_HOURS), reread)


def model_refresh(reader: Reader) -> dict[str, ModelRefresh]:
    """Every entry, by the model's name in dbt."""
    return {name: _entry(reader.child(name)) for name in reader.names(MODEL)}


def model_refresh_schema() -> Schema:
    """One model's entry, for tools that write it."""
    schema = object_schema(
        {
            "after": {
                "type": "array",
                "minItems": 1,
                "maxItems": MOST_LOADS,
                "uniqueItems": True,
                "items": {"type": "string", "pattern": f"^{JOB.pattern}$"},
                "description": "The load jobs whose scheduled refresh makes the "
                "model due. Several must all succeed for the same reporting date.",
            },
            "at": text_schema(
                f"^{AT.pattern}$",
                "The time of day the model is due, in the reporting time zone, on "
                'the 24-hour clock, such as "06:00".',
            ),
            "weekdays": {
                "type": "array",
                "minItems": 1,
                "maxItems": 7,
                "uniqueItems": True,
                "items": {"type": "integer", "minimum": 1, "maximum": 7},
                "description": "The days at applies to, from 1 (Monday). Every "
                "day, unset.",
            },
            "max_age_hours": {
                "type": "integer",
                "minimum": 1,
                "maximum": MOST_HOURS,
                "description": "How old the model's data may get. It checks a rule "
                "and starts no build.",
            },
            "reread_days": {
                "type": "integer",
                "minimum": 1,
                "maximum": MOST_DAYS,
                "description": "For an incremental model: how many days of changed "
                "rows an ordinary build reads again. A longer gap never builds "
                "incrementally.",
            },
        },
        empty=False,
    )
    schema["minProperties"] = 1
    schema["dependentRequired"] = {"weekdays": ["at"]}
    schema["allOf"] = [
        {"not": {"required": ["after", "at"]}},
        {
            "if": {"required": ["reread_days"]},
            "then": {"anyOf": [{"required": ["after"]}, {"required": ["at"]}]},
        },
    ]
    return schema
