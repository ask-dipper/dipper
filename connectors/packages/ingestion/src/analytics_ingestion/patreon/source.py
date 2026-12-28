"""Patreon campaigns, tiers, members, pledge events and posts (ADR 0058).

``PATREON`` is the source's public interface: its manifest, ``TABLES``, and
``kit.windowed.load``. It imports no orchestrator and keeps no cursor.

Patreon API v2 (``https://www.patreon.com/api/oauth2/v2/``) provides no
server-side date filtering and no payouts/fees endpoints, so every table is a
full-refresh snapshot replaced by each load. Requests authenticate through
``kit.oauth.RotatingOAuth2Auth`` (ADR 0121), which rotates and persists
Patreon's single-use refresh tokens under ingestion state.

Pagination follows ``meta.pagination.cursors.next`` via dlt's
``JSONResponseCursorPaginator`` so ``fields[...]``, ``include`` and
``page[count]`` stay intact on every page.
"""

from collections.abc import Callable, Iterator, Mapping
from datetime import UTC, datetime
from functools import cache
from typing import cast

import dlt
from dlt.extract.resource import DltResource
from dlt.sources.helpers.rest_client.client import RESTClient
from dlt.sources.helpers.rest_client.paginators import JSONResponseCursorPaginator

from analytics_ingestion.kit.http import retrying_session
from analytics_ingestion.kit.oauth import OAuthClient, RotatingOAuth2Auth
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.rest import Row, TableSpec
from analytics_ingestion.kit.schema import DECLARED_ONLY, with_table
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import WindowedSource, WindowRead
from analytics_ingestion.patreon.settings import SETTINGS
from analytics_ingestion.patreon.tables import (
    CAMPAIGN_ATTRS,
    CAMPAIGNS,
    MEMBER_ATTRS,
    MEMBERS,
    PLEDGE_EVENT_ATTRS,
    PLEDGE_EVENTS,
    POST_ATTRS,
    POSTS,
    SPECS,
    TIER_ATTRS,
    TIERS,
)

SOURCE = "patreon"
BASE_URL = "https://www.patreon.com/api/oauth2/v2/"
TOKEN_URL = "https://www.patreon.com/api/oauth2/token"
MEMBERS_PAGE_SIZE = 1000
PLEDGE_EVENTS_PAGE_SIZE = 500
POSTS_PAGE_SIZE = 100

TABLES = tuple(spec.manifest for spec in SPECS)
Rows = Iterator[Row]


def _client(env: Mapping[str, str]) -> RESTClient:
    settings = SETTINGS.read(env)
    oauth = OAuthClient(
        settings_stem=SOURCE,
        token_url=TOKEN_URL,
        client_id=text_value(settings, "client_id"),
        client_secret=text_value(settings, "client_secret"),
        seed_refresh_token=text_value(settings, "refresh_token"),
    )
    return RESTClient(
        base_url=BASE_URL,
        headers={"Accept": "application/json"},
        auth=RotatingOAuth2Auth(env, oauth),
        paginator=JSONResponseCursorPaginator(
            cursor_path="meta.pagination.cursors.next",
            cursor_param="page[cursor]",
        ),
        session=retrying_session(),
    )


def _documents(
    client: RESTClient, path: str, params: Mapping[str, object]
) -> Iterator[dict[str, object]]:
    """Every JSON:API document page from ``path``, failing on errors or
    missing ``data`` list."""
    for page in client.paginate(path, params=dict(params), data_selector="$"):
        body = json_object(cast(object, page.response.json()))
        if body is None or "errors" in body or not isinstance(body.get("data"), list):
            raise ValueError(f"{path} answered without a valid JSON:API data list")
        yield body


def _items(
    document: Mapping[str, object], key: str = "data"
) -> list[dict[str, object]]:
    raw = document.get(key)
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError(f"Patreon JSON:API {key} must be a list")
    parsed: list[dict[str, object]] = []
    for entry in cast(list[object], raw):
        obj = json_object(entry)
        if obj is None:
            raise ValueError(f"Patreon JSON:API {key} entry must be an object")
        parsed.append(obj)
    return parsed


def _record_id(item: Mapping[str, object], label: str) -> str:
    raw_id = item.get("id")
    if not isinstance(raw_id, str) or not raw_id:
        raise ValueError(f"Patreon {label} record is missing a string id")
    return raw_id


def _unpack(
    item: Mapping[str, object], extra: Mapping[str, object], label: str
) -> dict[str, object]:
    record_id = _record_id(item, label)
    attrs = json_object(item.get("attributes"))
    if attrs is None:
        raise ValueError(f"Patreon {label} record {record_id} is missing attributes")
    return {**attrs, "id": record_id, **extra}


def _rel_data(item: Mapping[str, object], name: str) -> object:
    raw_rels = item.get("relationships")
    if raw_rels is None:
        return None
    rels = json_object(raw_rels)
    if rels is None:
        raise ValueError(f"Patreon relationships must be an object ({name})")
    raw_rel = rels.get(name)
    if raw_rel is None:
        return None
    rel = json_object(raw_rel)
    if rel is None:
        raise ValueError(f"Patreon relationship {name} must be an object")
    return rel.get("data")


def _rel_ids(item: Mapping[str, object], name: str) -> list[str]:
    data = _rel_data(item, name)
    if data is None:
        return []
    if (obj := json_object(data)) is not None:
        return [_record_id(obj, name)]
    if isinstance(data, list):
        ids: list[str] = []
        for entry in cast(list[object], data):
            obj = json_object(entry)
            if obj is None:
                raise ValueError(f"Patreon relationship {name} entry must be an object")
            ids.append(_record_id(obj, name))
        return ids
    raise ValueError(f"Patreon relationship {name} data must be an object or list")


def _campaign_rows(client: RESTClient) -> Rows:
    params: dict[str, object] = {"fields[campaign]": ",".join(CAMPAIGN_ATTRS)}
    seen: set[str] = set()
    for doc in _documents(client, "campaigns", params):
        for item in _items(doc):
            cid = _record_id(item, "campaign")
            if cid in seen:
                continue
            seen.add(cid)
            yield CAMPAIGNS.row(_unpack(item, {}, "campaign"))


def _tier_rows(client: RESTClient) -> Rows:
    params: dict[str, object] = {
        "include": "tiers",
        "fields[campaign]": "",
        "fields[tier]": ",".join(TIER_ATTRS),
    }
    seen: set[str] = set()
    for doc in _documents(client, "campaigns", params):
        owner: dict[str, str] = {}
        for camp in _items(doc):
            camp_id = _record_id(camp, "campaign")
            for tier_id in _rel_ids(camp, "tiers"):
                owner[tier_id] = camp_id
        for item in _items(doc, "included"):
            if item.get("type") != "tier":
                continue
            tier_id = _record_id(item, "tier")
            if tier_id in seen:
                continue
            seen.add(tier_id)
            yield TIERS.row(_unpack(item, {"campaign_id": owner.get(tier_id)}, "tier"))


def _member_rows(client: RESTClient, campaign_ids: Callable[[], list[str]]) -> Rows:
    params: dict[str, object] = {
        "include": "currently_entitled_tiers,user",
        "fields[member]": ",".join(MEMBER_ATTRS),
        "page[count]": MEMBERS_PAGE_SIZE,
    }
    seen: set[str] = set()
    for campaign_id in campaign_ids():
        path = f"campaigns/{campaign_id}/members"
        for doc in _documents(client, path, params):
            for item in _items(doc):
                mid = _record_id(item, "member")
                if mid in seen:
                    continue
                seen.add(mid)
                users = _rel_ids(item, "user")
                extra: dict[str, object] = {
                    "campaign_id": campaign_id,
                    "user_id": users[0] if users else None,
                    "currently_entitled_tier_ids": _rel_ids(
                        item, "currently_entitled_tiers"
                    ),
                }
                yield MEMBERS.row(_unpack(item, extra, "member"))


def _pledge_event_rows(
    client: RESTClient, campaign_ids: Callable[[], list[str]]
) -> Rows:
    params: dict[str, object] = {
        "include": "pledge_history",
        "fields[member]": "",
        "fields[pledge-event]": ",".join(PLEDGE_EVENT_ATTRS),
        "page[count]": PLEDGE_EVENTS_PAGE_SIZE,
    }
    seen: set[str] = set()
    for campaign_id in campaign_ids():
        path = f"campaigns/{campaign_id}/members"
        for doc in _documents(client, path, params):
            owner: dict[str, str] = {}
            for member in _items(doc):
                member_id = _record_id(member, "member")
                for event_id in _rel_ids(member, "pledge_history"):
                    owner[event_id] = member_id
            for item in _items(doc, "included"):
                if item.get("type") != "pledge-event":
                    continue
                event_id = _record_id(item, "pledge-event")
                if event_id in seen:
                    continue
                seen.add(event_id)
                extra = {"campaign_id": campaign_id, "member_id": owner.get(event_id)}
                yield PLEDGE_EVENTS.row(_unpack(item, extra, "pledge-event"))


def _post_rows(client: RESTClient, campaign_ids: Callable[[], list[str]]) -> Rows:
    params: dict[str, object] = {
        "fields[post]": ",".join(POST_ATTRS),
        "page[count]": POSTS_PAGE_SIZE,
    }
    seen: set[str] = set()
    for campaign_id in campaign_ids():
        path = f"campaigns/{campaign_id}/posts"
        for doc in _documents(client, path, params):
            for item in _items(doc):
                pid = _record_id(item, "post")
                if pid in seen:
                    continue
                seen.add(pid)
                yield POSTS.row(_unpack(item, {"campaign_id": campaign_id}, "post"))


def _resource(spec: TableSpec, reader: Callable[[], Rows]) -> DltResource:
    return dlt.resource(
        with_table(reader),
        name=spec.name,
        primary_key=list(spec.key),
        write_disposition="replace",
        columns=spec.columns(),
        schema_contract=DECLARED_ONLY,
    )


def read(env: Mapping[str, str], _start: datetime, end: datetime) -> WindowRead:
    """All Patreon snapshot tables in full. Settings fail before any request."""
    client = _client(env)

    @cache
    def campaign_ids() -> list[str]:
        found = [
            _record_id(item, "campaign")
            for doc in _documents(client, "campaigns", {"fields[campaign]": ""})
            for item in _items(doc)
        ]
        return list(dict.fromkeys(found))

    @dlt.source(name=SOURCE)
    def source() -> list[DltResource]:
        return [
            _resource(CAMPAIGNS, lambda: _campaign_rows(client)),
            _resource(TIERS, lambda: _tier_rows(client)),
            _resource(MEMBERS, lambda: _member_rows(client, campaign_ids)),
            _resource(PLEDGE_EVENTS, lambda: _pledge_event_rows(client, campaign_ids)),
            _resource(POSTS, lambda: _post_rows(client, campaign_ids)),
        ]

    return WindowRead(source(), min(end, datetime.now(UTC)))


PATREON = WindowedSource(SOURCE, TABLES, read)
