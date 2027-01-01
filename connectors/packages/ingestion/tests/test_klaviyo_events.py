"""Klaviyo's windowed tables: events and what they bring along, and flow
figures, against an offline fake."""

from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.events import AGGREGATE
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import (
    PAGES,
    REPORTS,
    WINDOW,
    FakeKlaviyo,
    Page,
    environment,
    event,
    fake,
    metric,
    rows,
)
from tests.source_environment import KLAVIYO_KEY as KEY


def test_windowed_tables_merge_and_snapshots_replace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = environment(tmp_path)
    _ = fake(monkeypatch)
    _ = load(KLAVIYO, env, WINDOW)
    _ = fake(
        monkeypatch,
        metrics=[[metric("M2", "Clicked Email")]],
        events=[{"data": [event("E1", [])]}],
    )

    _ = load(KLAVIYO, env, WINDOW)

    assert rows(tmp_path, "select id, name from raw_klaviyo.metrics") == [
        ("M2", "Clicked Email")
    ]
    assert rows(tmp_path, "select count(*) from raw_klaviyo.events") == [(3,)]
    assert rows(tmp_path, "select count(*) from raw_klaviyo.flow_daily") == [(2,)]


def test_excluded_metrics_are_never_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Klaviyo cannot leave a metric out, so the others are read one by one.
    by_metric: dict[str, list[Page]] = {
        "events@M1": [{"data": [event("E1", [], "M1")]}],
        "events@M3": [{"data": [event("E3", [], "M3")]}],
    }
    klaviyo = fake(monkeypatch, **by_metric)
    settings: dict[str, object] = {"api_key": KEY, "excluded_metric_ids": "M2,M9"}

    report = load(KLAVIYO, environment(tmp_path, settings), WINDOW, ["events"])

    filters = [
        query
        for r in klaviyo.requests
        if urlsplit(r.url or "").path == "/api/events"
        for query in parse_qs(urlsplit(r.url or "").query).get("filter", [])
    ]
    window = (
        "greater-or-equal(datetime,2026-11-10T07:00:00+00:00),"
        "less-than(datetime,2026-11-11T07:00:00+00:00)"
    )
    assert filters == [
        f'and(equals(metric_id,"{metric}"),{window})' for metric in ("M1", "M3")
    ]
    assert report["events_rows"] == 2
    assert rows(
        tmp_path, "select id, metric_id from raw_klaviyo.events order by id"
    ) == [
        ("E1", "M1"),
        ("E3", "M3"),
    ]


@pytest.mark.parametrize(
    ("detail", "loads"),
    [(f"{AGGREGATE}: M2.", True), ("Something else is wrong.", False)],
)
def test_an_aggregate_metric_is_skipped_and_any_other_refusal_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, detail: str, loads: bool
) -> None:
    # Klaviyo keeps only totals for an aggregate metric and refuses to list
    # its events; the metrics API does not say which metrics those are.
    pages: dict[str, list[Page]] = {
        **PAGES,
        "events@M1": [{"data": [event("E1", [], "M1")]}],
        "events@M3": [{"data": [event("E3", [], "M3")]}],
    }
    _ = FakeKlaviyo(
        pages, failures={"events@M2": [(400, detail)]}, reports=REPORTS
    ).install(monkeypatch)
    settings: dict[str, object] = {"api_key": KEY, "excluded_metric_ids": "M9"}
    env = environment(tmp_path, settings)

    if not loads:
        with pytest.raises(PipelineStepFailed, match=detail):
            _ = load(KLAVIYO, env, WINDOW, ["events"])
        return
    _ = load(KLAVIYO, env, WINDOW, ["events"])
    assert rows(tmp_path, "select id from raw_klaviyo.events order by id") == [
        ("E1",),
        ("E3",),
    ]


@pytest.mark.parametrize("excluded", ["", "M1,", "M1 M2"])
def test_excluded_metrics_must_be_ids_separated_by_commas(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, excluded: str
) -> None:
    klaviyo = fake(monkeypatch)
    settings: dict[str, object] = {"api_key": KEY, "excluded_metric_ids": excluded}
    with pytest.raises(ValueError, match="excluded_metric_ids"):
        _ = load(KLAVIYO, environment(tmp_path, settings), WINDOW, ["events"])
    assert not klaviyo.requests


def test_included_and_excluded_metrics_cannot_both_be_set(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    klaviyo = fake(monkeypatch)
    settings: dict[str, object] = {
        "api_key": KEY,
        "included_metric_ids": "M1",
        "excluded_metric_ids": "M2",
    }
    with pytest.raises(ValueError, match="not both"):
        _ = load(KLAVIYO, environment(tmp_path, settings), WINDOW, ["events"])
    assert not klaviyo.requests


def test_wrong_metric_fails_the_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pages: dict[str, list[Page]] = {"events@M1": [[event("E1", [], "M2")]]}
    _ = fake(monkeypatch, **pages)
    env = environment(tmp_path, {"api_key": KEY, "included_metric_ids": "M1"})
    with pytest.raises(PipelineStepFailed, match="different metric"):
        _ = load(KLAVIYO, env, WINDOW, ["events"])
