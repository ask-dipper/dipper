"""Exercise the real cursor, retry and writer paths with synthetic event slices."""

from collections.abc import Iterator, Mapping
from datetime import datetime, timedelta
from pathlib import Path
from threading import Barrier, Event
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed
from dlt.sources.helpers.rest_client.client import RESTClient

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo import readers
from analytics_ingestion.klaviyo.api import Settings, rest_client
from analytics_ingestion.klaviyo.readers import event_pages
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import (
    START,
    WINDOW,
    FakeKlaviyo,
    attribution,
    environment,
    event,
    rows,
)
from tests.source_environment import KLAVIYO_KEY

WIDTH = timedelta(seconds=9600)
OPTIONS: dict[str, object] = {
    "api_key": KLAVIYO_KEY,
    "event_readers": "3",
    "event_slices_per_reader": "3",
}


class Uneven(FakeKlaviyo):
    """Keep the first cursor busy until a free reader starts the fourth slice."""

    def __init__(self) -> None:
        super().__init__(failures={"events": [429]})
        self.first = Barrier(3, timeout=10)
        self.fourth = Event()
        self.calls: list[tuple[int, int]] = []

    def page(
        self, path: str, query_text: str
    ) -> tuple[Mapping[str, object], str | None]:
        assert path == "events"
        query = parse_qs(query_text)
        bounds = query["filter"][0].split("datetime,")[1:]
        start, end = (datetime.fromisoformat(t.split(")")[0]) for t in bounds)
        part = (start - START) // WIDTH
        assert start == START + part * WIDTH and end == start + WIDTH
        offset = int(query.get("offset", ["0"])[0])
        self.calls.append((part, offset))
        if part < 3 and not offset:
            _ = self.first.wait()
        if part == 3:
            self.fourth.set()
        if part == 0 and offset:
            assert self.fourth.wait(10)
        following = None
        if part == 0 and offset < 4:
            query["offset"] = [str(offset + 1)]
            following = "https://a.klaviyo.com/api/events?" + urlencode(
                query, doseq=True
            )
        identity = f"E{part}{offset}"
        row = event(identity, [f"A{identity}"])
        row["attributes"] = {"datetime": start.isoformat()}
        return {
            "data": [row],
            "included": [attribution(f"A{identity}", identity)],
        }, following


def test_readers_reuse_clients_and_finish_every_cursor(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = Uneven()
    _ = api.install(monkeypatch)
    clients: set[RESTClient] = set()
    pages = readers.pages

    def tracked_pages(
        client: RESTClient, window: tuple[datetime, datetime], metrics: list[str] | None
    ) -> Iterator[dict[str, object]]:
        clients.add(client)
        return pages(client, window, metrics)

    monkeypatch.setattr(readers, "pages", tracked_pages)
    result = load(
        KLAVIYO,
        environment(tmp_path, OPTIONS),
        WINDOW,
        ["events", "event_attributions"],
    )
    expected = [(i, 0) for i in range(9)] + [(0, j) for j in range(1, 5)]
    assert sorted(api.calls) == sorted(expected)
    assert len(clients) == 3
    assert len(api.requests) == len(expected) + 1  # one retry after 429
    ids = sorted(f"E{i}{j}" for i, j in expected)
    assert result["events_rows"] == result["event_attributions_rows"] == len(ids)
    assert rows(tmp_path, "select id from raw_klaviyo.events order by id") == [
        (i,) for i in ids
    ]
    assert rows(
        tmp_path,
        "select event_id, id from raw_klaviyo.event_attributions order by event_id",
    ) == [(i, f"A{i}") for i in ids]


@pytest.mark.parametrize(
    ("readers_count", "duration", "expected"),
    [(1, 86400, 1), (3, 3599, 1), (3, 7199, 1), (3, 14401, 4), (2, 86400, 6)],
)
def test_only_split_whole_hours_in_parallel(
    monkeypatch: pytest.MonkeyPatch, readers_count: int, duration: int, expected: int
) -> None:
    api = FakeKlaviyo({"events": [[]]}).install(monkeypatch)
    settings = Settings(
        KLAVIYO_KEY, None, event_readers=readers_count, event_slices_per_reader=3
    )
    window = (START, START + timedelta(seconds=duration))
    assert (
        len(list(event_pages(rest_client(KLAVIYO_KEY), settings, window))) == expected
    )
    assert len(api.requests) == expected


@pytest.mark.parametrize("offset, count", [(0, 6), (1, 1)])
def test_each_slice_finishes_each_metric_and_fractional_windows_stay_serial(
    monkeypatch: pytest.MonkeyPatch, offset: int, count: int
) -> None:
    api = FakeKlaviyo({"events@A": [[], []], "events@B": [[]]}).install(monkeypatch)
    settings = Settings(
        KLAVIYO_KEY,
        None,
        event_readers=3,
        event_slices_per_reader=2,
        included_metric_ids=frozenset({"A", "B"}),
    )
    window = (START + timedelta(microseconds=offset), WINDOW[1])
    pages = list(event_pages(rest_client(KLAVIYO_KEY), settings, window))
    assert len(pages) == len(api.requests) == 3 * count


def test_bad_page_aborts_before_queued_ranges_and_preserves_last_load(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = FakeKlaviyo({"events": [[event("prior", [])]]}).install(monkeypatch)
    _ = load(KLAVIYO, environment(tmp_path), WINDOW, ["events"])
    bad = event("bad", [])
    bad["attributes"] = {"datetime": WINDOW[1].isoformat()}
    api = FakeKlaviyo({"events": [[], [bad], [event("later", [])]]})
    _ = api.install(monkeypatch)
    with pytest.raises(PipelineStepFailed, match="outside its requested time range"):
        _ = load(KLAVIYO, environment(tmp_path, OPTIONS), WINDOW, ["events"])
    # Only the first three chains, never their third page or a fourth slice.
    queries = [parse_qs(urlsplit(r.url or "").query) for r in api.requests]
    assert sum("filter" in query for query in queries) == 3
    assert 4 <= len(queries) <= 6
    assert all(query.get("page[cursor]", ["1"]) == ["1"] for query in queries)
    assert rows(tmp_path, "select id from raw_klaviyo.events") == [("prior",)]
