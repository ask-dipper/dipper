"""Daily Klaviyo audience reports, independent of event and profile loads."""

from collections.abc import Iterator, Mapping
from datetime import UTC, datetime
from time import sleep
from typing import cast

import dlt
from dlt.extract.resource import DltResource
from dlt.sources.helpers.rest_client.client import RESTClient
from requests import HTTPError

from analytics_ingestion.kit import windowed
from analytics_ingestion.kit.redaction import redacted_http_error
from analytics_ingestion.klaviyo.api import (
    Settings,
    Table,
    documents,
    records,
    resource_object,
    rest_client,
    text_key,
)
from analytics_ingestion.klaviyo.audience_series import (
    FORM,
    SEGMENT,
    Days,
    Rows,
    count,
    daily,
    identity,
)

NAME = "klaviyo_audience"
FORMS = Table(
    "forms",
    (
        text_key("id", "Klaviyo form ID."),
        {"name": "name", "data_type": "text", "description": "Current form name."},
        {"name": "status", "data_type": "text", "description": "Current form status."},
    ),
    "Current Klaviyo form definitions.",
)
LISTS = Table(
    "list_counts_daily",
    (
        text_key("list_id", "Klaviyo list ID."),
        {
            "name": "date_day",
            "data_type": "date",
            "description": "UTC day of observation.",
            "primary_key": True,
            "nullable": False,
        },
        {
            "name": "observed_at",
            "data_type": "timestamp",
            "nullable": False,
            "description": "UTC time when the list count was retrieved.",
        },
        {
            "name": "list_name",
            "data_type": "text",
            "description": "List name at observation.",
        },
        {
            "name": "profile_count",
            "data_type": "bigint",
            "nullable": False,
            "description": "All profiles, with or without marketing consent.",
        },
    ),
    "Latest observed size of each list on each UTC day.",
    merge=True,
)
TABLES = (FORMS, FORM, SEGMENT, LISTS)


def _text(value: object) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Missing Klaviyo audience text field")
    return value


def _entities(
    client: RESTClient, kind: str, fields: str
) -> Iterator[tuple[str, dict[str, object]]]:
    seen: set[str] = set()
    for doc in documents(client, kind + "s", {f"fields[{kind}]": fields}):
        for item in records(doc):
            record = resource_object(item)
            key = identity(record.get("id"))
            if record.get("type") != kind or key in seen:
                raise ValueError(f"Unexpected or duplicate Klaviyo {kind}")
            seen.add(key)
            yield key, resource_object(record.get("attributes"))


def _forms(client: RESTClient) -> Rows:
    for key, attrs in _entities(client, "form", "name,status"):
        yield {
            "id": key,
            "name": _text(attrs.get("name")),
            "status": _text(attrs.get("status")),
        }


def _detail(client: RESTClient, key: str) -> dict[str, object] | None:
    try:
        response = client.get(
            f"lists/{key}", params={"additional-fields[list]": "profile_count"}
        )
        response.raise_for_status()
    except HTTPError as error:
        status = error.response.status_code if error.response is not None else None
        if status == 404:
            # A list can disappear between the listing and its paced detail read.
            return None
        message = "Klaviyo list count request failed"
        if status is not None:
            message += f" (HTTP {status})"
        if status == 403:
            message += "; check lists:read"
        problem = redacted_http_error(error, message)
    else:
        doc = resource_object(cast(object, response.json()))
        data = resource_object(doc.get("data"))
        if doc.get("errors") or data.get("type") != "list" or data.get("id") != key:
            raise ValueError("Unexpected Klaviyo list detail")
        return resource_object(data.get("attributes"))
    raise problem


def _counts(client: RESTClient) -> Rows:
    for index, (key, _) in enumerate(_entities(client, "list", "name")):
        if index:
            sleep(4.1)
        attrs = _detail(client, key)
        if attrs is None:
            continue
        observed = datetime.now(UTC)
        yield {
            "list_id": key,
            "date_day": observed.date(),
            "observed_at": observed,
            "list_name": _text(attrs.get("name")),
            "profile_count": count(attrs.get("profile_count"), "profile_count"),
        }


def _created(rows: Rows) -> Iterator[object]:
    yield dlt.mark.materialize_table_schema()
    yield from rows


@dlt.source(name=NAME, max_table_nesting=0)
def audience(client: RESTClient, days: Days) -> Iterator[DltResource]:
    for table, rows in (
        (FORMS, _forms(client)),
        (FORM, daily(client, FORM, days)),
        (SEGMENT, daily(client, SEGMENT, days)),
        (LISTS, _counts(client)),
    ):
        yield table.hinted(dlt.resource(_created(rows), name=table.name))


def read(env: Mapping[str, str], start: datetime, end: datetime) -> windowed.WindowRead:
    client = rest_client(Settings.read(env).api_key)
    accounts = [
        resource_object(item)
        for doc in documents(client, "accounts", {"fields[account]": "timezone"})
        for item in records(doc)
    ]
    if len(accounts) != 1:
        raise ValueError("Expected one Klaviyo account for audience reports")
    zone = _text(resource_object(accounts[0].get("attributes")).get("timezone"))
    return windowed.read_days(lambda days: audience(client, days), start, end, zone)


AUDIENCE = windowed.WindowedSource(
    NAME, tuple(table.manifest for table in TABLES), read
)
