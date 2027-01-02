"""Meta Ads through dlt's own session, so its retries and timeout apply."""

import json
from pathlib import Path
from urllib.parse import urlsplit

import pytest
import requests

from analytics_ingestion.kit import windowed
from analytics_ingestion.meta_ads.source import META_ADS_INSIGHTS
from tests.conftest import ThrottledAdapter
from tests.meta_fakes import Row
from tests.source_environment import ACCOUNT
from tests.test_meta_ads import END, START, environment


def edge(request: requests.PreparedRequest) -> str:
    path = urlsplit(request.url or "").path
    return path.removeprefix(f"/v27.0/{ACCOUNT}").strip("/")


def empty(request: requests.PreparedRequest) -> str:
    """An empty page for every edge, and an ad account in UTC."""
    payload: Row = (
        {"data": []} if edge(request) else {"id": ACCOUNT, "timezone_name": "UTC"}
    )
    return json.dumps(payload)


@pytest.mark.parametrize(
    "fault",
    [
        (400, {"message": "Service temporarily unavailable", "code": 2}),
        (500, {"message": "An unknown error occurred", "code": 1}),
    ],
)
def test_live_requests_retry_meta_transient_errors(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, fault: tuple[int, Row]
) -> None:
    """Meta reports a passing outage as code 1 or 2, even with HTTP 400."""
    status, error = fault
    failures = [status, status]
    answered: list[int] = []

    def answer(request: requests.PreparedRequest) -> int:
        failing = edge(request) == "insights" and failures
        answered.append(failures.pop(0) if failing else 200)
        return answered[-1]

    def body(request: requests.PreparedRequest) -> str:
        # The adapter asks for the status first, then the body.
        if answered[-1] != 200:
            return json.dumps({"error": error})
        return empty(request)

    _ = throttled_adapter("graph.facebook.com", body, answer)

    report = windowed.load(
        META_ADS_INSIGHTS, environment(tmp_path), (START, END), ["ad_insights"]
    )

    assert report["ad_insights_rows"] == 0
    assert not failures


def test_a_next_page_is_asked_for_without_the_token_meta_puts_in_its_link(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    """Meta's links repeat the token, and a failed connection's error and the
    HTTP debug log both quote the whole URL."""
    asked: list[str] = []

    def body(request: requests.PreparedRequest) -> str:
        if edge(request) != "insights":
            return empty(request)
        url = str(request.url)
        asked.append(url)
        # An empty page can still link the next one.
        following = f"{url}&access_token=EAAlinked&after=a%3D%3D"
        paging = {"next": following} if len(asked) == 1 else {}
        return json.dumps({"data": [], "paging": paging})

    _ = throttled_adapter("graph.facebook.com", body, lambda _: 200)

    _ = windowed.load(
        META_ADS_INSIGHTS, environment(tmp_path), (START, END), ["ad_insights"]
    )

    assert asked[1] == f"{asked[0]}&after=a%3D%3D"
