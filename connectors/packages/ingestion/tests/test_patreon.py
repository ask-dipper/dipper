"""Patreon reads campaigns, tiers, members, pledge events and posts from
JSON:API v2 endpoints using rotating OAuth 2.0 refresh tokens."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from dlt.pipeline.exceptions import PipelineStepFailed
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit.oauth import OAuthReauthRequired
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.patreon.source import PATREON
from tests.duckdb_reads import source_rows
from tests.source_environment import (
    PATREON_CLIENT_ID,
    PATREON_CLIENT_SECRET,
    PATREON_REFRESH_TOKEN,
    write_settings,
)

START = datetime(2026, 12, 5, 7, tzinfo=UTC)
END = START + timedelta(days=1)
Record = dict[str, object]


def _campaign(key: str, tier_ids: list[str]) -> Record:
    return {
        "id": key,
        "type": "campaign",
        "attributes": {
            "name": f"Creator {key}",
            "vanity": f"creator-{key}",
            "url": f"https://www.patreon.com/creator-{key}",
            "currency": "USD",
            "patron_count": 2,
            "is_monthly": True,
            "created_at": "2024-01-01T00:00:00+00:00",
            "published_at": "2024-01-02T00:00:00+00:00",
            "thanks_msg": "ignored",
        },
        "relationships": {
            "tiers": {"data": [{"id": tid, "type": "tier"} for tid in tier_ids]}
        },
    }


def _tier(key: str, amount_cents: int = 500) -> Record:
    return {
        "id": key,
        "type": "tier",
        "attributes": {
            "title": f"Tier {key}",
            "amount_cents": amount_cents,
            "patron_count": 1,
            "published": True,
            "discord_role_ids": ["r1"],
            "created_at": "2024-01-01T00:00:00+00:00",
        },
    }


def _member(
    key: str, user_id: str, tier_ids: list[str], event_ids: list[str]
) -> Record:
    return {
        "id": key,
        "type": "member",
        "attributes": {
            "full_name": f"Patron {key}",
            "email": f"{key}@example.invalid",
            "patron_status": "active_patron",
            "last_charge_status": "Paid",
            "pledge_cadence": 1,
            "currently_entitled_amount_cents": 500,
            "will_pay_amount_cents": 500,
            "campaign_lifetime_support_cents": 1500,
            "is_free_trial": False,
            "is_gifted": False,
            "last_charge_date": "2026-12-01T00:00:00+00:00",
            "note": "private creator note",
        },
        "relationships": {
            "user": {"data": {"id": user_id, "type": "user"}},
            "currently_entitled_tiers": {
                "data": [{"id": tid, "type": "tier"} for tid in tier_ids]
            },
            "pledge_history": {
                "data": [{"id": eid, "type": "pledge-event"} for eid in event_ids]
            },
        },
    }


def _pledge_event(key: str, tier_id: str, amount_cents: int = 500) -> Record:
    return {
        "id": key,
        "type": "pledge-event",
        "attributes": {
            "type": "subscription",
            "date": "2026-12-01T00:00:00+00:00",
            "amount_cents": amount_cents,
            "currency_code": "USD",
            "payment_status": "Paid",
            "pledge_payment_status": "valid",
            "tier_id": tier_id,
            "tier_title": f"Tier {tier_id}",
        },
    }


def _post(key: str, tier_ids: list[str]) -> Record:
    return {
        "id": key,
        "type": "post",
        "attributes": {
            "title": f"Post {key}",
            "url": f"https://www.patreon.com/posts/{key}",
            "is_paid": False,
            "is_public": False,
            "published_at": "2026-12-03T12:00:00+00:00",
            "tiers": tier_ids,
            "content": "<p>ignored body</p>",
        },
    }


def _project_fields(item: Record, requested: set[str]) -> Record:
    """Enforce Patreon API v2 sparse fieldsets: omit unrequested attributes."""
    attrs = json_object(item.get("attributes"))
    if attrs is None:
        return dict(item)
    kept = {k: v for k, v in attrs.items() if k in requested}
    return {**item, "attributes": kept}


def _linked_ids(item: Record, rel_name: str) -> list[str]:
    rels = json_object(item.get("relationships")) or {}
    rel = json_object(rels.get(rel_name)) or {}
    data = rel.get("data")
    if not isinstance(data, list):
        return []
    return [
        str(entry["id"])
        for raw in cast(list[object], data)
        if (entry := json_object(raw)) is not None and "id" in entry
    ]


class FakePatreon:
    """In-memory Patreon OAuth + JSON:API v2 server enforcing sparse fieldsets
    and 1-item cursor pagination via ``meta.pagination.cursors.next``."""

    def __init__(
        self,
        campaigns: list[Record],
        tiers: dict[str, Record],
        members: dict[str, list[Record]],
        events: dict[str, Record],
    ) -> None:
        self.campaigns = campaigns
        self.tiers = tiers
        self.members = members
        self.events = events
        self.posts: dict[str, list[Record]] = {}
        self.valid_refresh = PATREON_REFRESH_TOKEN
        self.valid_access = ""
        self.refresh_count = 0
        self.reject_refresh = False

    def install(self, monkeypatch: pytest.MonkeyPatch) -> FakePatreon:
        def send(
            adapter: HTTPAdapter, request: requests.PreparedRequest, **__: object
        ) -> requests.Response:
            response = requests.Response()
            response.request = request
            response.url = request.url or ""
            response.connection = adapter
            url = urlsplit(request.url or "")
            assert url.hostname == "www.patreon.com"
            if url.path == "/api/oauth2/token":
                return self.token_response(request, response)
            assert request.headers["Authorization"] == f"Bearer {self.valid_access}"
            query = {
                k: v[0] for k, v in parse_qs(url.query, keep_blank_values=True).items()
            }
            response.status_code = 200
            response.raw = BytesIO(json.dumps(self._api(url.path, query)).encode())
            return response

        monkeypatch.setattr(HTTPAdapter, "send", send)
        return self

    def token_response(
        self, request: requests.PreparedRequest, response: requests.Response
    ) -> requests.Response:
        form = {k: v[0] for k, v in parse_qs(str(request.body)).items()}
        assert form["client_id"] == PATREON_CLIENT_ID
        assert form["client_secret"] == PATREON_CLIENT_SECRET
        if self.reject_refresh or form["refresh_token"] != self.valid_refresh:
            response.status_code = 400
            response.raw = BytesIO(b'{"error": "invalid_grant"}')
            return response
        self.refresh_count += 1
        self.valid_access = f"patreon-at-{self.refresh_count}"
        self.valid_refresh = f"patreon-rt-{self.refresh_count}"
        payload = {
            "access_token": self.valid_access,
            "refresh_token": self.valid_refresh,
            "expires_in": 3600,
            "token_type": "Bearer",
        }
        response.status_code = 200
        response.raw = BytesIO(json.dumps(payload).encode())
        return response

    def _api(self, path: str, query: dict[str, str]) -> Record:
        idx = int(query.get("page[cursor]", "0"))
        include = query.get("include", "")
        if path == "/api/oauth2/v2/campaigns":
            return self._campaigns_page(idx, query, include)
        cid = path.split("/")[5]
        if path.endswith("/members"):
            return self._members_page(cid, idx, query, include)
        if path.endswith("/posts"):
            wanted = set(filter(None, query.get("fields[post]", "").split(",")))
            items = self.posts.get(cid, [])
            chunk = [_project_fields(p, wanted) for p in items[idx : idx + 1]]
            return self._wrap(chunk, idx, len(items), [])
        raise AssertionError(f"Unexpected Patreon path: {path}")

    def _campaigns_page(self, idx: int, query: dict[str, str], include: str) -> Record:
        wanted = set(filter(None, query.get("fields[campaign]", "").split(",")))
        chunk = [_project_fields(c, wanted) for c in self.campaigns[idx : idx + 1]]
        included: list[Record] = []
        if "tiers" in include and chunk:
            tw = set(filter(None, query.get("fields[tier]", "").split(",")))
            included = [
                _project_fields(self.tiers[tid], tw)
                for tid in _linked_ids(chunk[0], "tiers")
            ]
        return self._wrap(chunk, idx, len(self.campaigns), included)

    def _members_page(
        self, cid: str, idx: int, query: dict[str, str], include: str
    ) -> Record:
        items = self.members.get(cid, [])
        wanted = set(filter(None, query.get("fields[member]", "").split(",")))
        chunk = [_project_fields(m, wanted) for m in items[idx : idx + 1]]
        included: list[Record] = []
        if "pledge_history" in include and chunk:
            ew = set(filter(None, query.get("fields[pledge-event]", "").split(",")))
            included = [
                _project_fields(self.events[eid], ew)
                for eid in _linked_ids(chunk[0], "pledge_history")
            ]
        return self._wrap(chunk, idx, len(items), included)

    def _wrap(
        self, chunk: list[Record], idx: int, total: int, included: list[Record]
    ) -> Record:
        body: Record = {"data": chunk}
        if included:
            body["included"] = included
        if idx + 1 < total:
            body["meta"] = {"pagination": {"cursors": {"next": str(idx + 1)}}}
        return body


def test_patreon_loads_multi_campaign_paginated_snapshots_and_deduplicates(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = write_settings(tmp_path)
    api = FakePatreon(
        campaigns=[
            _campaign("c1", ["t1"]),
            _campaign("c2", ["t2"]),
            _campaign("c1", ["t1"]),
        ],
        tiers={"t1": _tier("t1", 500), "t2": _tier("t2", 1500)},
        members={
            "c1": [
                _member("m1", "u1", ["t1"], ["e1"]),
                _member("m1", "u1", ["t1"], ["e1"]),
            ],
            "c2": [_member("m2", "u2", ["t2"], ["e2"])],
        },
        events={
            "e1": _pledge_event("e1", "t1", 500),
            "e2": _pledge_event("e2", "t2", 1500),
        },
    ).install(monkeypatch)
    api.posts = {"c1": [_post("post1", ["t1"])], "c2": [_post("post2", ["t2"])]}

    first = load(PATREON, env, (START, END))
    assert api.refresh_count == 1
    assert first["campaigns_rows"] == 2
    assert first["tiers_rows"] == 2
    assert first["members_rows"] == 2
    assert first["pledge_events_rows"] == 2
    assert first["posts_rows"] == 2

    # Page 2+ kept fields[...] intact (names and cadence not null).
    assert source_rows(
        tmp_path,
        "patreon",
        "select id, name from raw_patreon.campaigns order by id",
    ) == [("c1", "Creator c1"), ("c2", "Creator c2")]
    assert source_rows(
        tmp_path,
        "patreon",
        "select id, campaign_id, user_id, pledge_cadence "
        "from raw_patreon.members order by id",
    ) == [("m1", "c1", "u1", "1"), ("m2", "c2", "u2", "1")]
    assert source_rows(
        tmp_path,
        "patreon",
        "select id, campaign_id, member_id, amount_cents "
        "from raw_patreon.pledge_events order by id",
    ) == [("e1", "c1", "m1", 500), ("e2", "c2", "m2", 1500)]

    # Second run reuses persisted token and replaces snapshots.
    api.campaigns = [_campaign("c1", ["t1"])]
    api.members = {"c1": [_member("m1", "u1", ["t1"], ["e1"])]}
    api.posts = {"c1": [_post("post1", ["t1"])]}
    _ = load(PATREON, env, (START, END))
    assert api.refresh_count == 1
    assert source_rows(tmp_path, "patreon", "select id from raw_patreon.members") == [
        ("m1",)
    ]


def test_patreon_empty_account_creates_all_tables(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = write_settings(tmp_path)
    _ = FakePatreon(campaigns=[], tiers={}, members={}, events={}).install(monkeypatch)
    result = load(PATREON, env, (START, END))
    assert all(
        result[f"{t}_rows"] == 0
        for t in ("campaigns", "tiers", "members", "pledge_events", "posts")
    )
    tables = {
        row[0]
        for row in source_rows(
            tmp_path,
            "patreon",
            "select table_name from information_schema.tables "
            "where table_schema = 'raw_patreon'",
        )
    }
    assert {"campaigns", "tiers", "members", "pledge_events", "posts"} <= tables


def test_patreon_rejects_reauth_missing_attributes_unlinked_included_and_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = write_settings(tmp_path)
    api = FakePatreon(campaigns=[], tiers={}, members={}, events={}).install(
        monkeypatch
    )
    api.reject_refresh = True
    with pytest.raises(OAuthReauthRequired, match="patreon") as caught:
        _ = load(PATREON, env, (START, END), tables=["campaigns"])
    assert PATREON_REFRESH_TOKEN not in str(caught.value)
    api.reject_refresh = False

    def serve_body(body: Record) -> None:
        def send(
            adapter: HTTPAdapter, request: requests.PreparedRequest, **__: object
        ) -> requests.Response:
            response = requests.Response()
            response.request = request
            response.url = request.url or ""
            response.connection = adapter
            if (request.url or "").endswith("/oauth2/token"):
                return api.token_response(request, response)
            response.status_code = 200
            response.raw = BytesIO(json.dumps(body).encode())
            return response

        monkeypatch.setattr(HTTPAdapter, "send", send)

    # JSON:API errors array beside data fails.
    serve_body({"data": [], "errors": [{"detail": "bad"}]})
    with pytest.raises(PipelineStepFailed, match="JSON:API data list"):
        _ = load(PATREON, env, (START, END), tables=["campaigns"])

    # Missing attributes fails instead of loading null columns.
    serve_body({"data": [{"id": "c1", "type": "campaign"}]})
    with pytest.raises(PipelineStepFailed, match="missing attributes"):
        _ = load(PATREON, env, (START, END), tables=["campaigns"])

    # Unlinked included tier fails required campaign_id instead of silent drop.
    serve_body(
        {
            "data": [{"id": "c1", "type": "campaign", "attributes": {}}],
            "included": [_tier("t_orphan", 500)],
        }
    )
    with pytest.raises(PipelineStepFailed, match="without campaign_id"):
        _ = load(PATREON, env, (START, END), tables=["tiers"])
