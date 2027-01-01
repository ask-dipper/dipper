"""Exercise the real cursor, retry and writer paths with synthetic event slices."""

from datetime import timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.api import Settings, rest_client
from analytics_ingestion.klaviyo.readers import event_pages
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import (
    START,
    WINDOW,
    FakeKlaviyo,
    environment,
    event,
    rows,
)
from tests.source_environment import KLAVIYO_KEY

OPTIONS: dict[str, object] = {
    "api_key": KLAVIYO_KEY,
    "event_readers": "3",
    "event_slices_per_reader": "3",
}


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
