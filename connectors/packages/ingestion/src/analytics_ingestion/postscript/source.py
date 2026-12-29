"""Postscript SMS subscribers and keywords for one window of update times
(ADR 0058).

``POSTSCRIPT`` is the source's public interface: its manifest, ``TABLES``,
and ``kit.windowed.load``. It imports no orchestrator and keeps no cursor.

``read`` is the whole source: one dlt ``rest_api`` config for Postscript's
v2 API, ``GET /api/v2/subscribers`` and ``GET /api/v2/keywords``. Those are
the only lists the API has; campaigns, flows, messages and their results
cannot be listed.

* ``subscribers`` reads every subscriber whose ``updated_at`` falls in the
  window, merged on its ``id``, so a subscriber who opts out or changes
  later lands once, at the latest state.
* ``subscriber_ids`` lists every subscriber Postscript has now, replaced by
  each load. It prunes ``subscribers``: a subscriber it no longer lists was
  removed in Postscript, and the load deletes it from raw (``kit.prune``).
* ``keywords`` is the shop's keywords, a snapshot replaced by each load.

Postscript lists subscribers 25 at a time, with no page size to ask for,
in ascending ``ps_id`` order whatever ``sort`` says. Its ``page`` number is
ignored once a filter is set (every page answers page 1) and refused past
page 1,000, so each list is read by keyset: the next request asks for
``ps_id__gt`` the last one's largest ``ps_id``, until a page reports
``page_info.total_pages`` 1 or comes back empty (``PsIdPages``). A filtered
list slows with the rows it matches: on a send day an
hour of updates is 20,000 subscribers, and Postscript answered its first
page in 26 seconds or failed at 30 with HTTP 500 (live, 2026-11-27). So the
window is normally read five minutes at a time. In long windows, a day
that fits on one page is read whole. The id listing reads a day of joins at
a time, several slices at once (dlt's ``parallelized``), which keeps them
under Postscript's 15 requests a second per key. The list answers only the
default subscription type; ``subscription_type=all`` and
``sort=created_at__asc`` fail with HTTP 500. dlt retries 429s and server
errors with backoff.

Objects are flattened into columns (``subscriptions__promotional__can_send``);
``properties``, ``data`` and ``tags`` stay JSON. Only the columns declared
here load: a field Postscript adds is dropped until it is declared.
Postscript's times carry no offset; they are UTC.

``postscript.json`` holds the shop's private API key.
"""

from collections.abc import Iterator, Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import cast

import dlt
from dlt.extract.source import DltSource
from dlt.sources.helpers.requests import Client, Session
from dlt.sources.helpers.rest_client.auth import BearerTokenAuth
from dlt.sources.helpers.rest_client.paginators import BasePaginator
from dlt.sources.rest_api import rest_api_source
from dlt.sources.rest_api.typing import EndpointResource, RESTAPIConfig
from requests import Request, RequestException, Response

from analytics_ingestion.kit.http import retrying_session
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.rest import TableSpec, resource
from analytics_ingestion.kit.schema import Fields
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import CONFIRM_EMPTY, WindowedSource, utc_text
from analytics_ingestion.postscript.settings import SETTINGS

SOURCE = "postscript"
BASE_URL = "https://api.postscript.io/api/v2/"
SUBSCRIBERS = "subscribers"
SUBSCRIBER_IDS = "subscriber_ids"
KEYWORDS = "keywords"
KEY = ("id",)
# The window is read in slices of this length, several at once.
UPDATE_SLICE = timedelta(minutes=5)
# The id listing reads joins a day at a time, from before Postscript's first
# shop through tomorrow, so a subscriber who joins during the listing is in it.
JOIN_SLICE = timedelta(days=1)
FIRST_JOIN = datetime(2018, 1, 1, tzinfo=UTC)

SUBSCRIBER_FIELDS: Fields = {
    "id": ("text", "Postscript subscriber identity; merge key."),
    "ps_id": ("bigint", "Postscript's on-site tracking ID for the subscriber."),
    "email": ("text", "The subscriber's email address."),
    "phone_number": ("text", "The subscriber's phone number, E.164."),
    "shopify_customer_id": ("bigint", "Shopify customer ID; 0 when there is none."),
    "created_at": ("timestamp", "When the subscriber joined."),
    "updated_at": ("timestamp", "When Postscript last changed them; the window."),
    "subscriptions__promotional__can_send": (
        "bool",
        "Whether the shop may send them marketing messages.",
    ),
    "subscriptions__transactional__can_send": (
        "bool",
        "Whether the shop may send them transactional messages.",
    ),
    "properties": ("json", "Subscriber properties, a JSON object."),
    "data": ("json", "Other subscriber data, a JSON object."),
    "tags": ("json", "Tags on the subscriber, a JSON list."),
}
SUBSCRIBER_ID_FIELDS: Fields = {"id": ("text", "Postscript subscriber identity.")}
KEYWORD_FIELDS: Fields = {
    "id": ("text", "Postscript keyword identity."),
    "keyword": ("text", "The keyword subscribers text in."),
    "triggered_count": ("bigint", "Times the keyword was texted."),
    "created_at": ("timestamp", "When the keyword was created."),
    "updated_at": ("timestamp", "When the keyword last changed."),
}


def _is_page(body: Mapping[str, object]) -> bool:
    """Whether ``body`` has the paging fields of a Postscript list. No empty
    page has been seen live, so one may leave its list out."""
    info = json_object(body.get("page_info")) or {}
    return all(isinstance(info.get(name), int) for name in ("page", "total_pages"))


SUBSCRIBER_SPEC = TableSpec(
    SUBSCRIBERS,
    "subscribers",
    SUBSCRIBER_FIELDS,
    KEY,
    "Postscript SMS subscribers by update time, each at its "
    "latest state, opted out ones included.",
    window="updated_at",
    selector="subscribers",
    parallelized=True,
)
SUBSCRIBER_ID_SPEC = TableSpec(
    SUBSCRIBER_IDS,
    "subscribers",
    SUBSCRIBER_ID_FIELDS,
    KEY,
    "Every subscriber Postscript has now; subscribers it no longer lists are deleted.",
    selector="subscribers",
    prunes=SUBSCRIBERS,
    listless=_is_page,
    parallelized=True,
)
KEYWORD_SPEC = TableSpec(
    KEYWORDS,
    "keywords",
    KEYWORD_FIELDS,
    KEY,
    "The shop's Postscript keywords as they are now.",
    selector="keywords",
    paginator="single_page",
)
SPECS = (SUBSCRIBER_SPEC, SUBSCRIBER_ID_SPEC, KEYWORD_SPEC)
# The manifest: what this source can load, for any orchestrator.
TABLES = tuple(spec.manifest for spec in SPECS)


def read(env: Mapping[str, str], start: datetime, end: datetime) -> DltSource:
    """Subscribers changed in ``[start, end)``, and every subscriber id and
    keyword. Settings fail before any request."""
    listed, confirming = SUBSCRIBER_ID_SPEC, CONFIRM_EMPTY in env
    if confirming:
        listed = replace(listed, listless=None)
    auth = BearerTokenAuth(text_value(SETTINGS.read(env), "api_key"))
    config: RESTAPIConfig = {
        "client": {
            "base_url": BASE_URL,
            "session": retrying_session(),
            "auth": auth,
            "headers": {"Accept": "application/json"},
            # The client's paginator is copied for each list read, so the
            # slices read at once keep their own place.
            "paginator": PsIdPages(confirming),
        },
        "resources": [
            _slices("updates", start, end, auth=auth),
            _slices("joins", FIRST_JOIN, _tomorrow()),
            _subscribers(SUBSCRIBER_SPEC, "updates", "updated_at"),
            _subscribers(listed, "joins", "created_at"),
            resource(KEYWORD_SPEC, {}),
        ],
    }
    return rest_api_source(config, name=SOURCE)


Slice = dict[str, str]


def _slices(
    name: str,
    start: datetime,
    end: datetime,
    *,
    auth: BearerTokenAuth | None = None,
) -> dlt.sources.DltResource:
    """Let dlt read every slice, including days that looked empty. Choose
    widths lazily so reading keywords or ids never requests updates."""

    def slices() -> Iterator[list[Slice]]:
        if auth is None or end - start < timedelta(days=3):
            yield _ranges(start, end, JOIN_SLICE if auth is None else UPDATE_SLICE)
            return
        # Bound the extra work on busy days. Only the real read retries.
        client = Client(
            raise_for_status=False, request_max_attempts=1, request_timeout=5
        )
        with retrying_session(client) as session:
            at = start
            while at < end:
                until = min(at + timedelta(days=1), end)
                quiet = _one_page(session, auth, at, until)
                yield _ranges(at, until, until - at if quiet else UPDATE_SLICE)
                at = until

    return dlt.resource(slices, name=name, selected=False)()


def _ranges(start: datetime, end: datetime, step: timedelta) -> list[Slice]:
    found: list[Slice] = []
    at = start
    while at < end:
        found.append({"gte": utc_text(at), "lt": utc_text(min(at + step, end))})
        at += step
    return found


def _one_page(
    session: Session, auth: BearerTokenAuth, start: datetime, end: datetime
) -> bool:
    """If a wide query times out, read five minutes at a time."""
    params = {"updated_at__gte": utc_text(start), "updated_at__lt": utc_text(end)}
    try:
        response = session.get(
            BASE_URL + "subscribers",
            params=params,
            auth=auth,
            headers={"Accept": "application/json"},
        )
        if response.status_code != 200:
            return False
        body = json_object(cast(object, response.json())) or {}
    except (RequestException, ValueError):
        return False
    info = json_object(body.get("page_info")) or {}
    return (
        isinstance(body.get("subscribers"), list)
        and info.get("page") == 1
        and info.get("total_pages") in (0, 1)
    )


def _tomorrow() -> datetime:
    """The start of tomorrow, UTC."""
    today = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    return today + timedelta(days=1)


def _subscribers(spec: TableSpec, slices: str, field: str) -> EndpointResource:
    """Subscribers whose ``field`` falls in each of ``slices``, page by
    page, several slices at once."""
    params = {
        f"{field}__gte": f"{{resources.{slices}.gte}}",
        f"{field}__lt": f"{{resources.{slices}.lt}}",
    }
    return resource(spec, params)


class PsIdPages(BasePaginator):
    """Postscript's subscriber list by keyset on ``ps_id``: each request asks
    for rows after the previous page's largest ``ps_id``. An empty page ends
    the list; ``confirming`` a table is empty, one that says more follow fails."""

    def __init__(self, confirming: bool) -> None:
        super().__init__()
        self.confirming = confirming
        self.after: int | None = None

    def update_state(
        self, response: Response, data: list[object] | None = None
    ) -> None:
        rows = [json_object(row) for row in data or []]
        found = [row.get("ps_id") for row in rows if row is not None]
        if len(found) != len(rows) or not all(isinstance(n, int) for n in found):
            raise ValueError("Postscript /subscribers returned a row without ps_id")
        body = json_object(cast(object, response.json())) or {}
        pages = (json_object(body.get("page_info")) or {}).get("total_pages")
        more = isinstance(pages, int) and pages > 1
        if self.confirming and not found and more:
            raise ValueError("Postscript /subscribers was empty but not the last page")
        if not found or (isinstance(pages, int) and pages <= 1):
            self._has_next_page = False
            return
        self.after = max(cast(list[int], found))

    def update_request(self, request: Request) -> None:
        if self.after is not None:
            params = cast(dict[str, str], request.params or {})
            request.params = {**params, "ps_id__gt": str(self.after)}


POSTSCRIPT = WindowedSource(SOURCE, TABLES, read)
