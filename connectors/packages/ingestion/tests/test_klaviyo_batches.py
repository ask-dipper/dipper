"""Conversion lookups across sparse pages, through the installed REST paginator."""

import re
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.api import documents, rest_client
from analytics_ingestion.klaviyo.events import AGGREGATE
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import (
    WINDOW,
    FakeKlaviyo,
    Page,
    environment,
    event,
    rows,
)
from tests.source_environment import KLAVIYO_KEY


def lookups(api: FakeKlaviyo) -> list[list[str]]:
    return [
        re.findall(r'"([^"]+)"', parse_qs(url.query)["filter"][0])
        for request in api.requests
        if (url := urlsplit(request.url or "")).path == "/api/profiles"
    ]


def test_dense_page_sends_full_batches_before_reading_more(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pages: list[Page] = [
        [event(str(i), [], profile=f"P{i:03}") for i in range(225)],
        [event("extra", [], profile="P224")],
    ]
    api = FakeKlaviyo({"events": pages}).install(monkeypatch)
    _ = load(KLAVIYO, environment(tmp_path), WINDOW, ["profiles"])
    assert [len(batch) for batch in lookups(api)] == [100, 100, 25]
    assert api.paths() == [
        "/api/events",
        "/api/profiles",
        "/api/profiles",
        "/api/events",
        "/api/profiles",
    ]


def test_aggregate_refusal_after_a_page_fails_the_whole_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = environment(
        tmp_path,
        {
            "included_metric_ids": "PO1",
            "api_key": KLAVIYO_KEY,
            "conversion_metric_id": "PO1",
        },
    )
    api = FakeKlaviyo(
        {"events@PO1": [[event("E1", [])], []]},
        failures={"events@PO1": [None, (400, AGGREGATE)]},
    ).install(monkeypatch)
    with pytest.raises(PipelineStepFailed, match=AGGREGATE):
        _ = load(KLAVIYO, env, WINDOW, ["events", "profiles"])
    assert not lookups(api)
    _ = FakeKlaviyo({"events@PO1": [[event("E2", [])]]}).install(monkeypatch)
    _ = load(KLAVIYO, env, WINDOW, ["events"])
    assert rows(tmp_path, "select id from raw_klaviyo.events") == [("E2",)]


@pytest.mark.parametrize(
    "page", [[], [None], [{}], [{"data": [], "links": {"next": "more"}}]]
)
def test_malformed_or_truncated_pagination_is_not_an_empty_success(
    monkeypatch: pytest.MonkeyPatch, page: list[object]
) -> None:
    client = rest_client(KLAVIYO_KEY)

    def paginate(*_: object, **__: object) -> Iterator[list[object]]:
        yield page

    monkeypatch.setattr(client, "paginate", paginate)
    with pytest.raises(ValueError, match="Klaviyo"):
        _ = list(documents(client, "events"))
