"""PayPal POS (formerly Zettle) purchases and account transactions for one
window (ADR 0058).

``PAYPAL_POS`` is the source's public interface: its manifest, ``TABLES``,
and ``kit.windowed.load``. It imports no orchestrator and keeps no cursor.

``read`` is the whole source: one dlt ``rest_api`` config for the Purchase
API and the Finance API. The API key is traded for a token that lasts two
hours, and dlt trades it again before it ends.

* ``purchases`` never change. A refund is a purchase of its own. PayPal POS
  marks the refunded one later, which a day already read would not show, so
  the mark is not loaded; the refund names what it gives back.
* ``transactions`` are what reached the merchant's account, by the time it
  did, which can be hours after the sale.

Both are asked for until a page comes back empty.
"""

from collections.abc import Mapping
from dataclasses import replace
from datetime import datetime

from dlt.extract.source import DltSource
from dlt.sources.helpers.requests import Client
from dlt.sources.helpers.rest_client.auth import OAuth2ClientCredentials
from dlt.sources.helpers.rest_client.paginators import (
    JSONResponseCursorPaginator,
    OffsetPaginator,
)
from dlt.sources.rest_api import rest_api_source
from dlt.sources.rest_api.typing import RESTAPIConfig

from analytics_ingestion.kit.http import MINUTE_BACKOFF, retrying_session
from analytics_ingestion.kit.rest import Row, resource
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import WindowedSource, utc_text
from analytics_ingestion.paypal_pos.settings import SETTINGS
from analytics_ingestion.paypal_pos.tables import PURCHASES, SPECS, TRANSACTIONS

SOURCE = "paypal_pos"
BASE_URL = "https://purchase.izettle.com/"
TOKEN_URL = "https://oauth.zettle.com/token"
GRANT = "urn:ietf:params:oauth:grant-type:jwt-bearer"
# The largest page of purchases.
PAGE_SIZE = 1000

# The manifest: what this source can load, for any orchestrator.
TABLES = tuple(spec.manifest for spec in SPECS)


def read(env: Mapping[str, str], start: datetime, end: datetime) -> DltSource:
    """Purchases and transactions in ``[start, end)``. Settings fail before
    any request."""
    settings = SETTINGS.read(env)
    session = retrying_session(
        Client(raise_for_status=False, request_backoff_factor=MINUTE_BACKOFF)
    )
    # A paginator keeps its place, so each read makes its own.
    purchases = replace(
        PURCHASES,
        paginator=JSONResponseCursorPaginator(
            cursor_path="lastPurchaseHash",
            cursor_param="lastPurchaseHash",
            stop_after_empty_page=True,
        ),
    )
    transactions = replace(
        TRANSACTIONS, paginator=OffsetPaginator(limit=PAGE_SIZE, total_path=None)
    )
    config: RESTAPIConfig = {
        "client": {
            "base_url": BASE_URL,
            "headers": {"Accept": "application/json"},
            "auth": OAuth2ClientCredentials(
                access_token_url=TOKEN_URL,
                client_id=text_value(settings, "client_id"),
                client_secret="",
                access_token_request_data={
                    "grant_type": GRANT,
                    "assertion": text_value(settings, "api_key"),
                    # The key takes the secret's place, so none is sent.
                    "client_secret": None,
                },
                session=session,
            ),
            "session": session,
        },
        "resources": [
            resource(
                purchases,
                {
                    "startDate": utc_text(start),
                    "endDate": utc_text(end),
                    "limit": PAGE_SIZE,
                },
                _purchase,
            ),
            # These bounds are UTC, written without a zone.
            resource(
                transactions,
                {"start": utc_text(start, ""), "end": utc_text(end, "")},
            ),
        ],
    }
    return rest_api_source(config, name=SOURCE)


def _purchase(item: object) -> Row:
    """A dlt map step: a purchase, placed to about a kilometer. That tells one
    market from another without naming a door."""
    row = PURCHASES.row(item)
    for name in ("gps_coordinates__latitude", "gps_coordinates__longitude"):
        degrees = row[name]
        if isinstance(degrees, int | float):
            row[name] = round(degrees, 2)
    return row


PAYPAL_POS = WindowedSource(SOURCE, TABLES, read)
