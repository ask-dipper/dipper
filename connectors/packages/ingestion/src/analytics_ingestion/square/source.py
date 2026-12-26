"""Square orders, payments, refunds, locations and items for one window
(ADR 0058).

``SQUARE`` is the source's public interface: its manifest, ``TABLES``, and
``kit.windowed.load``. It imports no orchestrator and keeps no cursor.

``read`` is the whole source: one dlt ``rest_api`` config for Square's API.

* ``orders``, ``payments`` and ``refunds`` are windowed on the time Square last
  changed them and merged on ``id``, so one refunded later lands once, at its
  latest state. Orders and payments are asked for by location: Square needs the
  locations of the orders, and lists the main location's payments alone when
  none is named.
* ``locations`` and ``items`` are read in full and replaced.

Square's token may write as well. This source only sends GETs and the POST
that searches orders, which changes nothing.
"""

from collections.abc import Mapping
from dataclasses import replace
from datetime import datetime
from typing import cast

from dlt.extract.source import DltSource
from dlt.sources.helpers.rest_client.auth import BearerTokenAuth
from dlt.sources.helpers.rest_client.paginators import JSONResponseCursorPaginator
from dlt.sources.rest_api import rest_api_source
from dlt.sources.rest_api.typing import Endpoint, EndpointResource, RESTAPIConfig

from analytics_ingestion.kit.http import retrying_session
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.rest import Row, resource
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import WindowedSource, utc_text
from analytics_ingestion.square.settings import SETTINGS
from analytics_ingestion.square.tables import (
    ITEMS,
    LOCATIONS,
    ORDERS,
    PAYMENTS,
    REFUNDS,
    SPECS,
)

SOURCE = "square"
BASE_URL = "https://connect.squareup.com/"
# Square answers as this version of its API does until it retires it.
VERSION = "2026-11-18"
EACH_LOCATION = "{resources.locations.id}"
# Square lists only payments and refunds made in the last year unless told
# when to begin, whatever their change time. It opened in 2009.
FIRST = "2009-01-01T00:00:00Z"
# The largest pages of orders, and of payments and refunds.
ORDERS_PAGE = 500
PAYMENTS_PAGE = 100

# The manifest: what this source can load, for any orchestrator.
TABLES = tuple(spec.manifest for spec in SPECS)


def read(env: Mapping[str, str], start: datetime, end: datetime) -> DltSource:
    """Orders, payments and refunds changed in ``[start, end)``, the rest in
    full. Settings fail before any request."""
    changed: dict[str, object] = {
        "begin_time": FIRST,
        "updated_at_begin_time": utc_text(start),
        "updated_at_end_time": utc_text(end),
        "sort_field": "UPDATED_AT",
        "sort_order": "ASC",
        "limit": PAYMENTS_PAGE,
    }
    config: RESTAPIConfig = {
        "client": {
            "base_url": BASE_URL,
            "headers": {"Accept": "application/json", "Square-Version": VERSION},
            "auth": BearerTokenAuth(text_value(SETTINGS.read(env), "access_token")),
            "paginator": JSONResponseCursorPaginator(
                cursor_path="cursor", cursor_param="cursor"
            ),
            "session": retrying_session(),
        },
        "resources": [
            resource(LOCATIONS, {}),
            _orders(start, end),
            resource(PAYMENTS, {**changed, "location_id": EACH_LOCATION}),
            resource(REFUNDS, changed),
            resource(ITEMS, {"types": "ITEM"}),
        ],
    }
    return rest_api_source(config, name=SOURCE)


def _orders(start: datetime, end: datetime) -> EndpointResource:
    """Each location's orders, whose search takes its question in the body."""
    # A paginator keeps its place, so each read makes its own.
    pages = JSONResponseCursorPaginator(cursor_path="cursor", cursor_body_path="cursor")
    built = resource(replace(ORDERS, paginator=pages), {}, _order)
    updated = {"start_at": utc_text(start), "end_at": utc_text(end)}
    built["endpoint"] = {
        **cast(Endpoint, built.get("endpoint")),
        "method": "POST",
        "json": {
            "location_ids": [EACH_LOCATION],
            "limit": ORDERS_PAGE,
            "query": {
                "filter": {"date_time_filter": {"updated_at": updated}},
                # Square sorts only by the time it filters on.
                "sort": {"sort_field": "UPDATED_AT", "sort_order": "ASC"},
            },
        },
    }
    return built


def _order(item: object) -> Row:
    """A dlt map step: an order with the items of its returns, each naming the
    order that sold it, beside its own."""
    record = json_object(item) or {}
    given_back = [
        {**line, "source_order_id": found.get("source_order_id")}
        for found in _objects(record, "returns")
        for line in _objects(found, "return_line_items")
    ]
    return ORDERS.row({**record, "return_line_items": given_back})


def _objects(record: Mapping[str, object], name: str) -> list[dict[str, object]]:
    """The objects of the list ``name``, none when it is absent."""
    return cast(list[dict[str, object]], record.get(name) or [])


SQUARE = WindowedSource(SOURCE, TABLES, read)
