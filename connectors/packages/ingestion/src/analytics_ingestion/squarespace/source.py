"""Squarespace orders, transactions, catalog, contacts and discounts for one
window (ADR 0058).

``SQUARESPACE`` is the source's public interface: its manifest, ``TABLES``,
and ``kit.windowed.load``. It imports no orchestrator and keeps no cursor.

``read`` is the whole source: one dlt ``rest_api`` config for Squarespace's
Commerce and Contacts APIs on ``api.squarespace.com``.

* ``orders`` and ``transactions`` (``squarespace.sales``) are windowed on
  the time Squarespace last changed them and merged on ``id``, so an order
  fulfilled or refunded later lands once, at its latest state. The merge
  replaces the record's nested rows. A list of orders leaves out those whose
  payment is pending, failed or partly paid unless asked for each payment
  state, so it is asked for all of them.
* The rest (``squarespace.snapshots``) are read in full and replaced by each
  load, so a record Squarespace no longer has leaves raw.

Every list but the discounts pages by cursor (``squarespace.paging``), which
also finds the products their pages skip. Discounts page by offset, oldest
first, so one created during the read shifts no page. The bounds are
documented only as "after" and "before", so the window starts a second early;
merge makes the overlap harmless.

Squarespace allows 300 requests a minute, then answers 429 for a minute.
The lists are read one after another, and the retries wait 75 seconds in
all, which outlasts that minute.
"""

from collections.abc import Callable, Mapping
from dataclasses import replace
from datetime import datetime, timedelta
from typing import cast

from dlt.extract.source import DltSource
from dlt.sources.helpers.requests import Client
from dlt.sources.helpers.rest_client.auth import BearerTokenAuth
from dlt.sources.helpers.rest_client.paginators import OffsetPaginator
from dlt.sources.rest_api import rest_api_source
from dlt.sources.rest_api.typing import EndpointResource, RESTAPIConfig

from analytics_ingestion.kit.http import MINUTE_BACKOFF, retrying_session
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.rest import Row, TableSpec, resource
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import WindowedSource, utc_text
from analytics_ingestion.squarespace.paging import CursorPages, ProductPages
from analytics_ingestion.squarespace.sales import ORDERS, TRANSACTIONS
from analytics_ingestion.squarespace.settings import SETTINGS
from analytics_ingestion.squarespace.snapshots import (
    CONTACTS,
    DISCOUNTS,
    PRODUCTS,
    SNAPSHOTS,
)

SOURCE = "squarespace"
BASE_URL = "https://api.squarespace.com/"
# Squarespace asks each client to name itself; it limits default names more.
USER_AGENT = "Dipper Connectors"
# The largest page of contacts and of discounts; the other lists take none.
PAGE_SIZE = 1000
PAD = timedelta(seconds=1)
# Every payment state the order list can page with. Squarespace documents
# REFUND_PENDING, REFUND_FAILED and PARTIALLY_PAID too, but its cursor can't hold
# them: asked for any of those, a live site refused its own second page.
PAYMENT_STATES = (
    "NOT_CHARGED",
    "AUTHORIZED",
    "PAID",
    "REFUNDED",
    "PENDING",
    "FAILED",
)

SPECS = (ORDERS, TRANSACTIONS, *SNAPSHOTS)
# The manifest: what this source can load, for any orchestrator.
TABLES = tuple(spec.manifest for spec in SPECS)


def read(env: Mapping[str, str], start: datetime, end: datetime) -> DltSource:
    """Orders and transactions changed in ``[start, end)`` and the snapshots
    in full. Settings fail before any request."""
    config: RESTAPIConfig = {
        "client": {
            "base_url": BASE_URL,
            "headers": {"Accept": "application/json", "User-Agent": USER_AGENT},
            "auth": BearerTokenAuth(text_value(SETTINGS.read(env), "api_key")),
            "paginator": CursorPages(),
            "session": retrying_session(
                Client(raise_for_status=False, request_backoff_factor=MINUTE_BACKOFF)
            ),
        },
        "resources": [_resource(spec, start, end) for spec in SPECS],
    }
    return rest_api_source(config, name=SOURCE)


def _resource(spec: TableSpec, start: datetime, end: datetime) -> EndpointResource:
    params: dict[str, object] = {}
    shape: Callable[[object], Row] | None = None
    if spec.window is not None:
        params["modifiedAfter"] = utc_text(start - PAD, ".0Z")
        params["modifiedBefore"] = utc_text(end, ".0Z")
    if spec is ORDERS:
        params["paymentStates"] = ",".join(PAYMENT_STATES)
    elif spec is TRANSACTIONS:
        shape = _transaction
    elif spec is CONTACTS:
        params["pageSize"] = PAGE_SIZE
    elif spec is DISCOUNTS:
        params["sortDirection"] = "ASCENDING"
        # A paginator keeps its place, so each read makes its own.
        spec = replace(
            spec,
            paginator=OffsetPaginator(
                limit=PAGE_SIZE, total_path=None, has_more_path="hasNextPage"
            ),
        )
    elif spec is PRODUCTS:
        built = resource(replace(spec, paginator=ProductPages()), params)
        steps = built.get("processing_steps") or []
        built["processing_steps"] = [*steps, {"filter": _first_seen()}]
        return built
    return resource(spec, params, shape)


def _first_seen() -> Callable[[Row], bool]:
    """A dlt filter step that keeps the first row of each ID."""
    seen: set[object] = set()

    def first(row: Row) -> bool:
        new = row["id"] not in seen
        seen.add(row["id"])
        return new

    return first


def _transaction(item: object) -> Row:
    """A dlt map step: a transaction with its payments' refunds and fees,
    each under its payment's ID, beside the payments."""
    record = json_object(item) or {}
    payments = _objects(record, "payments")
    moved = {
        name: [
            {**entry, "paymentId": payment.get("id")}
            for payment in payments
            for entry in _objects(payment, name)
        ]
        for name in ("refunds", "processingFees")
    }
    return TRANSACTIONS.row({**record, **moved})


def _objects(record: Mapping[str, object], name: str) -> list[dict[str, object]]:
    """The objects of the list ``name``, none when it is absent or null. Any
    other value fails: a merge would replace the rows with fewer."""
    found = record.get(name)
    if found is None:
        return []
    entries = (
        [json_object(entry) for entry in cast(list[object], found)]
        if isinstance(found, list)
        else [None]
    )
    objects = [entry for entry in entries if entry is not None]
    if len(objects) != len(entries):
        raise ValueError(f"{TRANSACTIONS.path} returned a malformed {name}")
    return objects


SQUARESPACE = WindowedSource(SOURCE, TABLES, read)
