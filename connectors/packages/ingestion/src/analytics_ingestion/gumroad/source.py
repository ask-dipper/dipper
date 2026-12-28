"""Gumroad products, sales, payouts and subscribers for one window (ADR 0058).

``GUMROAD`` is the source's public interface: its manifest, ``TABLES``, and
``kit.windowed.load``. It imports no orchestrator and keeps no cursor.

``read`` is the whole source: one dlt ``rest_api`` config for Gumroad's v2 API
at ``https://api.gumroad.com/v2/`` (``gumroad.tables``):

* ``sales`` and ``payouts`` are windowed on ``created_at`` and merged on
  ``id``, so a sale refunded, disputed or cancelled later, or a payout that
  finishes processing later, lands once at its latest state. Gumroad filters
  both lists by ``after`` and ``before`` calendar dates (``YYYY-MM-DD``), so
  each request pads the UTC window by two calendar days on both ends,
  covering both exclusive day bounds and any seller time zone; merge makes
  the overlap harmless. ``payouts`` passes ``include_upcoming=false`` and
  skips only records whose explicit ``id`` is null (Gumroad's upcoming
  balance placeholder); a record missing the ``id`` key fails the load.
* ``products`` and ``subscribers`` are snapshots, read in full and replaced by
  each load. ``subscribers`` resolves ``product_id`` from ``products`` and
  passes ``paginated=true`` so Gumroad returns cursor pages.

Every list pages with dlt's ``JSONResponseCursorPaginator`` following
``next_page_key`` via ``page_key``. A response without ``success: true`` or
its expected list fails the read before loading. ``gumroad.json`` holds the
read-only OAuth ``access_token``, sent as an ``Authorization: Bearer`` header.
"""

from collections.abc import Callable, Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import cast

from dlt.sources.helpers.requests import Response
from dlt.sources.helpers.rest_client.auth import BearerTokenAuth
from dlt.sources.helpers.rest_client.paginators import JSONResponseCursorPaginator
from dlt.sources.rest_api import rest_api_source
from dlt.sources.rest_api.typing import EndpointResource, RESTAPIConfig

from analytics_ingestion.gumroad.settings import SETTINGS
from analytics_ingestion.gumroad.tables import (
    PAYOUTS,
    PRODUCTS,
    SALES,
    SPECS,
    SUBSCRIBERS,
)
from analytics_ingestion.kit.http import retrying_session
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.rest import TableSpec, resource
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import WindowedSource, WindowRead

SOURCE = "gumroad"
BASE_URL = "https://api.gumroad.com/v2/"
# Pad date-only bounds by two days so both exclusive bounds (1 day) and any
# seller time zone offset (up to 1 day) stay covered; merge absorbs overlap.
PAD = timedelta(days=2)

# The manifest: what this source can load, for any orchestrator.
TABLES = tuple(
    replace(spec.manifest, parent=PRODUCTS.name)
    if spec is SUBSCRIBERS
    else spec.manifest
    for spec in SPECS
)


def _check_reply(spec: TableSpec) -> Callable[..., None]:
    """Fail if an HTTP 200 payload omits ``success: true`` or its list."""

    def check(response: Response, *_args: object, **_kwargs: object) -> None:
        if not response.ok:
            return
        body = json_object(cast(object, response.json()))
        if (
            body is None
            or body.get("success") is not True
            or not isinstance(body.get(spec.selector), list)
        ):
            raise ValueError(
                f"{spec.path} answered without a successful list of {spec.selector}"
            )

    return check


def _has_id(item: object) -> bool:
    """Drop upcoming unpaid payout placeholders whose explicit ``id`` is null;
    records missing the ``id`` key still reach ``PAYOUTS.row`` and fail."""
    record = json_object(item)
    return record is None or "id" not in record or record["id"] is not None


def _date_params(start: datetime, end: datetime) -> dict[str, object]:
    first = (start.astimezone(UTC).date() - PAD).isoformat()
    last = (end.astimezone(UTC).date() + PAD).isoformat()
    return {"after": first, "before": last}


def _resource(spec: TableSpec, start: datetime, end: datetime) -> EndpointResource:
    params: dict[str, object] = {}
    if spec is SALES:
        params = _date_params(start, end)
    elif spec is PAYOUTS:
        params = {**_date_params(start, end), "include_upcoming": "false"}
    elif spec is SUBSCRIBERS:
        params = {
            "product_id": {
                "type": "resolve",
                "resource": PRODUCTS.name,
                "field": "id",
            },
            "paginated": "true",
        }
    built = resource(spec, params)
    endpoint = built.get("endpoint")
    assert isinstance(endpoint, dict)
    endpoint["response_actions"] = [_check_reply(spec)]
    if spec is PAYOUTS:
        steps = list(built.get("processing_steps") or ())
        built["processing_steps"] = [{"filter": _has_id}, *steps]
    return built


def read(env: Mapping[str, str], start: datetime, end: datetime) -> WindowRead:
    """Sales and payouts in ``[start, end)`` and product/subscriber snapshots
    in full, clamping coverage to ``now``. Settings fail before any request."""
    config: RESTAPIConfig = {
        "client": {
            "base_url": BASE_URL,
            "session": retrying_session(),
            "auth": BearerTokenAuth(text_value(SETTINGS.read(env), "access_token")),
            "headers": {"Accept": "application/json"},
            "paginator": JSONResponseCursorPaginator(
                cursor_path="next_page_key",
                cursor_param="page_key",
            ),
        },
        "resources": [_resource(spec, start, end) for spec in SPECS],
    }
    return WindowRead(rest_api_source(config, name=SOURCE), min(end, datetime.now(UTC)))


GUMROAD = WindowedSource(SOURCE, TABLES, read)
