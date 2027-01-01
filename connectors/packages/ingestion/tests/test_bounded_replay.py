"""Offline experiment, not a new Klaviyo scheduler or a source cursor."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import dagster as dg
import pytest

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import FakeKlaviyo, Page, environment, rows

DAY = "2026-01-02"
START = datetime.fromisoformat(DAY).replace(tzinfo=UTC)
BLOCK = timedelta(hours=3)
TARGET = START + 4 * BLOCK
LATER = TARGET + BLOCK
ACTIVITY = ("events", "event_attributions", "profiles")
KEYS = [dg.AssetKey(["raw", "klaviyo", name]) for name in ACTIVITY]


def bounded(start: datetime, target: datetime) -> Iterator[tuple[datetime, datetime]]:
    """Test-only caller. Advance by committed instants, not wall-clock days."""
    while start < target:
        end = min(start + BLOCK, target)
        yield start, end
        start = end


def serve(
    root: Path,
    tables: tuple[str, ...],
    window: tuple[datetime, datetime],
    pages: list[Page],
) -> None:
    first, end = window
    root.mkdir(exist_ok=True)
    api = FakeKlaviyo({"events": pages})
    try:
        with pytest.MonkeyPatch.context() as patch:
            _ = api.install(patch)
            report = load(KLAVIYO, environment(root), window, tables)
        if first == START + BLOCK:
            assert report["events_rows"] == 0
    finally:
        bounds = parse_qs(urlsplit(api.requests[0].url or "").query)["filter"][0]
        assert f"greater-or-equal(datetime,{first.isoformat()})" in bounds
        assert f"less-than(datetime,{end.isoformat()})" in bounds
        assert api.paths().count("/api/events") == len(pages)
        assert set(api.paths()) <= (
            {"/api/events", "/api/profiles"} if tables == ACTIVITY else {"/api/events"}
        )


def result(root: Path, tables: tuple[str, ...]) -> list[list[tuple[object, ...]]]:
    queries = ["select id, datetime, profile_id from raw_klaviyo.events order by id"]
    if tables == ACTIVITY:
        queries.extend(
            [
                "select id,event_id from raw_klaviyo.event_attributions order by id",
                "select id from raw_klaviyo.profiles order by id",
            ]
        )
    return [rows(root, sql) for sql in queries]


@pytest.mark.parametrize(("day", "hours"), [("2026-03-08", 23), ("2026-11-01", 25)])
def test_subday_targets_respect_local_midnights(day: str, hours: int) -> None:
    daily = dg.DailyPartitionsDefinition(
        start_date="2026-01-01", timezone="America/New_York"
    )
    span = daily.time_window_for_partition_key(day)
    start, end = span.start.astimezone(UTC), span.end.astimezone(UTC)
    assert end - start == timedelta(hours=hours)
    slices = list(bounded(start, end))
    assert slices[0][0] == start and slices[-1][1] == end
    assert all(
        left[1] == right[0] for left, right in zip(slices, slices[1:], strict=False)
    )
    assert all(timedelta(0) < last - first <= BLOCK for first, last in slices)
