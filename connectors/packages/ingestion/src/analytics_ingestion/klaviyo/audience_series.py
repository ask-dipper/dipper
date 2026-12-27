"""Account-day Klaviyo reports. Each request covers all groups at once."""

import re
from collections.abc import Iterator
from datetime import date, datetime, time, timedelta
from time import sleep
from typing import cast

from dlt.common.schema.typing import TColumnSchema
from dlt.sources.helpers.rest_client.client import RESTClient

from analytics_ingestion.klaviyo.api import (
    Table,
    documents,
    more_pages,
    resource_object,
    text_key,
)
from analytics_ingestion.registry import named_columns

Rows = Iterator[dict[str, object]]
Days = tuple[date, date]


def _series(kind: str, statistics: dict[str, str]) -> Table:
    columns: list[TColumnSchema] = [
        {
            "name": name,
            "data_type": "double" if name == "submit_rate" else "bigint",
            "description": description,
        }
        for name, description in statistics.items()
    ]
    return Table(
        f"{kind}_daily",
        (
            text_key(f"{kind}_id", f"Klaviyo {kind} ID."),
            {
                "name": "date_day",
                "data_type": "date",
                "nullable": False,
                "primary_key": True,
                "description": "Day in the Klaviyo account time zone.",
            },
            *columns,
        ),
        f"Daily statistics per Klaviyo {kind} in the account time zone.",
        window_field="date_day",
    )


FORM = _series(
    "form",
    {
        "viewed_form": "Form views, including repeat views.",
        "viewed_form_uniques": "Unique form viewers.",
        "submits": "Form submissions.",
        "submit_rate": "Submission rate as a fraction, reported by Klaviyo.",
    },
)
SEGMENT = _series(
    "segment",
    {
        "total_members": "Segment size.",
        "members_added": "Members added.",
        "members_removed": "Members removed.",
        "net_members_changed": "Signed change in segment size.",
    },
)


def identity(value: object) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", value):
        raise ValueError("Invalid Klaviyo audience ID")
    return value


def count(value: object, name: str) -> int:
    if type(value) is float and value.is_integer():
        value = int(value)
    lower = -(2**63) if name == "net_members_changed" else 0
    if type(value) is not int or not lower <= value < 2**63:
        raise ValueError(f"Invalid Klaviyo count: {name}")
    return value


def _value(name: str, value: object) -> int | float | None:
    if value is None:
        return None
    if name != "submit_rate":
        return count(value, name)
    if (
        isinstance(value, (float, int))
        and not isinstance(value, bool)
        and 0 <= value <= 1
    ):
        return float(value)
    raise ValueError("Invalid Klaviyo submit_rate")


def _day(value: object) -> date:
    if not isinstance(value, str) or not re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d.*", value
    ):
        raise ValueError("Invalid Klaviyo date_times")
    try:
        moment = datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("Invalid Klaviyo date_times") from None
    if moment.time() != time():
        raise ValueError("Expected a Klaviyo daily boundary")
    return moment.date()


def _array(value: object) -> list[object]:
    if not isinstance(value, list):
        raise ValueError("Expected a Klaviyo report array")
    return cast(list[object], value)


def _rows(table: Table, page: dict[str, object], span: Days, seen: set[str]) -> Rows:
    days = [_day(value) for value in _array(page.get("date_times"))]
    start, end = span
    if days != [start + timedelta(days=i) for i in range((end - start).days + 1)]:
        raise ValueError("Unexpected Klaviyo report days")
    key = table.key[0]
    for item in _array(page.get("results")):
        result = resource_object(item)
        group = identity(resource_object(result.get("groupings")).get(key))
        if group in seen:
            raise ValueError("Duplicate Klaviyo report group")
        seen.add(group)
        stats = resource_object(result.get("statistics"))
        values = {
            name: _array(stats.get(name)) for name in named_columns(table.columns[2:])
        }
        if any(len(series) != len(days) for series in values.values()):
            raise ValueError("Klaviyo statistics do not match report days")
        for index, day in enumerate(days):
            yield {
                key: group,
                "date_day": day,
                **{
                    name: _value(name, series[index]) for name, series in values.items()
                },
            }


def daily(client: RESTClient, table: Table, span: Days) -> Rows:
    first, last = span
    if table == SEGMENT:
        first = max(first, date(2023, 6, 1))
    kind = table.name.removesuffix("_daily") + "-series-report"
    while first <= last:
        end = min(first + timedelta(days=59), last)
        attributes = {
            "statistics": list(named_columns(table.columns[2:])),
            "timeframe": {"start": f"{first}T00:00:00", "end": f"{end}T23:59:59"},
            "interval": "daily",
        }
        body = {"data": {"type": kind, "attributes": attributes}}
        seen: set[str] = set()
        for doc in documents(client, kind + "s", body=body):
            data = resource_object(doc["data"])
            if data.get("type") != kind:
                raise ValueError("Unexpected Klaviyo report type")
            yield from _rows(
                table, resource_object(data.get("attributes")), (first, end), seen
            )
            if more_pages(doc) or end < last:
                sleep(31)
        first = end + timedelta(days=1)
