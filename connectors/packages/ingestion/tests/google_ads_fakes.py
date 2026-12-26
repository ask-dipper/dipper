"""Offline Google Ads v26 search responses and helpers for loading report fixtures."""

import json
import re
from collections.abc import Callable, Collection
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import cast

import pytest
from google.oauth2.credentials import Credentials
from requests import PreparedRequest

from analytics_ingestion.google_ads import source
from analytics_ingestion.kit.windowed import Metadata, load
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows
from tests.source_environment import CUSTOMER, write_settings

HOST = "googleads.googleapis.com"
ACCESS_TOKEN = "fixture-access-token"
NOT_APPROVED = "CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION"
WINDOW = (datetime(2026, 11, 1, tzinfo=UTC), datetime(2026, 11, 4, tzinfo=UTC))
Row = dict[str, object]
Report = Callable[[str, date, date], list[Row]]
BETWEEN = re.compile(r"segments\.date BETWEEN '(\S+)' AND '(\S+)'")
FROM = re.compile(r"\bFROM (\w+)")
# Fields Google refuses to select from a resource, as it answers live.
PROHIBITED = {"shopping_performance_view": ("metrics.view_through_conversions",)}


def failure(status: str, code: tuple[str, str], message: str) -> str:
    """Google's error body, with one GoogleAdsFailure detail."""
    kind, name = code
    error = {"errorCode": {kind: name}, "message": message}
    detail = {"errors": [error], "requestId": "fixture-request"}
    return json.dumps(
        {"error": {"status": status, "message": status.lower(), "details": [detail]}}
    )


DENIED = failure(
    "PERMISSION_DENIED",
    ("authorizationError", NOT_APPROVED),
    "The Cloud project only has Test access.",
)
REFUSED = failure(
    "INVALID_ARGUMENT",
    ("queryError", "PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE"),
    "Cannot select or filter on the given metric.",
)


def nothing(_resource: str, _start: date, _end: date) -> list[Row]:
    return []


@dataclass
class GoogleAds:
    """Answers v26 ``googleAds:search`` POSTs from in-memory rows, ``page_size``
    rows a page; ``statuses`` answer the first requests, then 200. ``denied``
    fails every request with Google's permission error."""

    entities: dict[str, list[Row]] = field(default_factory=dict)
    report: Report = nothing
    page_size: int = 2
    statuses: list[int] = field(default_factory=list)
    denied: bool = False
    requests: list[PreparedRequest] = field(default_factory=list)
    timeouts: list[object] = field(default_factory=list)

    def install(self, adapter: ThrottledAdapter) -> "GoogleAds":
        self.timeouts = adapter(HOST, self.answer, self.status)
        return self

    def status(self, request: PreparedRequest) -> int:
        self.requests.append(request)
        if self.denied:
            return 403
        if refused(request):
            return 400
        return self.statuses.pop(0) if self.statuses else 200

    def answer(self, request: PreparedRequest) -> str:
        if self.denied:
            return DENIED
        if refused(request):
            return REFUSED
        body = body_of(request)
        query = str(body["query"])
        found = FROM.search(query)
        assert found is not None, query
        window = BETWEEN.search(query)
        rows = (
            self.report(
                found.group(1),
                date.fromisoformat(window.group(1)),
                date.fromisoformat(window.group(2)),
            )
            if window
            else self.entities.get(found.group(1), [])
        )
        offset = int(str(body.get("pageToken") or 0))
        page = rows[offset : offset + self.page_size]
        answer: dict[str, object] = {"fieldMask": "fixture", "requestId": "fixture"}
        if page:
            # Google omits ``results`` from an empty page.
            answer["results"] = page
        if offset + self.page_size < len(rows):
            answer["nextPageToken"] = str(offset + self.page_size)
        return json.dumps(answer)

    def queries(self) -> list[str]:
        return [str(body_of(r)["query"]) for r in self.requests]

    def windows(self, resource: str) -> list[tuple[str, str]]:
        found: list[tuple[str, str]] = []
        for request in self.requests:
            body = body_of(request)
            query = str(body["query"])
            window = BETWEEN.search(query)
            if f"FROM {resource} " in query and window and "pageToken" not in body:
                found.append((window.group(1), window.group(2)))
        return found

    def resources(self) -> set[str]:
        return {
            found.group(1) for query in self.queries() if (found := FROM.search(query))
        }


def refused(request: PreparedRequest) -> bool:
    """Whether the query selects a field its resource refuses."""
    query = str(body_of(request)["query"])
    found = FROM.search(query)
    banned = PROHIBITED.get(found.group(1) if found else "", ())
    return any(field in query for field in banned)


def body_of(request: PreparedRequest) -> dict[str, object]:
    raw = cast(bytes, request.body or b"{}")
    return cast(dict[str, object], json.loads(raw))


def campaign(campaign_id: str, status: str = "ENABLED") -> Row:
    return {
        "campaign": {
            "resourceName": f"customers/{CUSTOMER}/campaigns/{campaign_id}",
            "id": campaign_id,
            "name": f"Campaign {campaign_id}",
            "status": status,
            "advertisingChannelType": "PERFORMANCE_MAX",
        },
        "campaignBudget": {"amountMicros": "50000000"},
    }


def ad(ad_group_id: str, ad_id: str) -> Row:
    return {
        "campaign": {"id": "1"},
        "adGroup": {"id": ad_group_id},
        "adGroupAd": {
            "status": "ENABLED",
            "ad": {
                "id": ad_id,
                "type": "RESPONSIVE_SEARCH_AD",
                "finalUrls": ["https://example.com/a", "https://example.com/b"],
            },
            "policySummary": {"approvalStatus": "APPROVED"},
        },
    }


def metrics(cost: str) -> Row:
    return {
        "impressions": "100",
        "clicks": "3",
        "costMicros": cost,
        "conversions": 1.5,
        "conversionsValue": 42.25,
    }


def daily(*campaigns: str, cost: str = "1500000") -> Report:
    """One campaign_daily row per campaign per day of every requested range."""

    def report(resource: str, start: date, end: date) -> list[Row]:
        if resource != "campaign":
            return []
        span = [start + timedelta(days=n) for n in range((end - start).days + 1)]
        return [
            {
                "campaign": {"id": c},
                "segments": {"date": day.isoformat()},
                "metrics": metrics(cost),
            }
            for day in span
            for c in campaigns
        ]

    return report


def environment(
    root: Path,
    monkeypatch: pytest.MonkeyPatch,
    settings: dict[str, object] | None = None,
) -> dict[str, str]:
    """Use an unexpiring token so the test never reaches Google's token endpoint."""

    def credentials(*_: object) -> Credentials:
        return Credentials(token=ACCESS_TOKEN)

    monkeypatch.setattr(source, "service_account_credentials", credentials)
    return write_settings(root, None if settings is None else {"google_ads": settings})


def read(
    env: dict[str, str],
    window: tuple[datetime, datetime] = WINDOW,
    tables: Collection[str] | None = None,
    time_zone: str = "UTC",
) -> Metadata:
    return load(source.windowed(time_zone), env, window, tables)


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "google_ads", sql)
