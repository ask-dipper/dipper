"""Klaviyo profiles selected by update time instead of conversion events."""

from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import WindowedSource, load
from analytics_ingestion.klaviyo.source_declaration import SOURCE
from tests.client_files import client
from tests.klaviyo_fakes import (
    WINDOW,
    FakeKlaviyo,
    environment,
    fake,
    query,
    record,
    rows,
)


@pytest.fixture
def updated(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> WindowedSource:
    config = client(
        monkeypatch,
        tmp_path,
        """
        sources:
          klaviyo:
            history_start: 2026-11-01
            load_updated_profiles: true
        """,
    )
    return SOURCE.loader(config, {}, None)


def test_profile_updates_without_events(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, updated: WindowedSource
) -> None:
    api = fake(
        monkeypatch,
        profiles=[
            [
                record("profile", "early", updated="2026-11-10T06:59:59.999Z"),
                record("profile", "start", updated="2026-11-10T02:00:00-05:00"),
            ],
            [
                record(
                    "profile",
                    "consent",
                    updated="2026-11-11T07:00:00.123455Z",
                    subscriptions={"email": {"consent": "SUBSCRIBED"}},
                    predictive_analytics={"ignored": True},
                ),
                record("profile", "end", updated="2026-11-11T07:00:00.123456Z"),
            ],
        ],
    )
    start, end = WINDOW
    window = (start, end.replace(microsecond=123456))
    env = environment(tmp_path)
    _ = load(updated, env, window, ["profiles"])
    assert api.paths() == ["/api/profiles"] * 2
    params = query(api, "/api/profiles")
    assert params["filter"] == [
        (
            "greater-than(updated,2026-11-10T06:59:59+00:00),"
            "less-than(updated,2026-11-11T07:00:01+00:00)"
        )
    ]
    assert params["additional-fields[profile]"] == ["subscriptions"]
    assert "predictive_analytics" not in params["fields[profile]"][0]
    assert rows(
        tmp_path,
        "select id, subscriptions::json->'email'->>'consent' "
        "from raw_klaviyo.profiles order by id",
    ) == [("consent", "SUBSCRIBED"), ("start", None)]

    _ = fake(monkeypatch, profiles=[[record("profile", "start")]])
    _ = load(updated, env, WINDOW, ["profile_ids"])
    assert rows(tmp_path, "select id from raw_klaviyo.profiles") == [("start",)]


@pytest.mark.parametrize(
    "value",
    [
        None,
        "invalid",
        "2026-11-10T10:00:00+00:65",
        "2026-11-10T29:00:00Z",
        "2026-11-10T10:00:00",
        "2026-11-10T06:59:59Z",
        "2026-11-11T07:00:00Z",
    ],
)
def test_bad_profile_time_fails_closed(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    updated: WindowedSource,
    value: str | None,
) -> None:
    _ = fake(monkeypatch, profiles=[[record("profile", "P1", updated=value)]])
    with pytest.raises(PipelineStepFailed, match="Klaviyo profile updated"):
        _ = load(updated, environment(tmp_path), WINDOW, ["profiles"])


def test_fractional_start_does_not_widen_by_more_than_a_second(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, updated: WindowedSource
) -> None:
    api = fake(
        monkeypatch,
        profiles=[
            [
                record("profile", "early", updated="2026-11-10T07:00:00.499999Z"),
                record("profile", "start", updated="2026-11-10T07:00:00.500000Z"),
            ]
        ],
    )
    start, end = WINDOW
    window = (start.replace(microsecond=500000), end)
    _ = load(updated, environment(tmp_path), window, ["profiles"])
    assert query(api, "/api/profiles")["filter"] == [
        (
            "greater-than(updated,2026-11-10T07:00:00+00:00),"
            "less-than(updated,2026-11-11T07:00:00+00:00)"
        )
    ]
    assert rows(tmp_path, "select id from raw_klaviyo.profiles") == [("start",)]


def test_denied_profiles_do_not_fall_back_to_events(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, updated: WindowedSource
) -> None:
    api = FakeKlaviyo(
        {}, failures={"profiles": [(403, "Missing profiles:read")]}
    ).install(monkeypatch)
    with pytest.raises(PipelineStepFailed, match="403"):
        _ = load(updated, environment(tmp_path), WINDOW, ["profiles"])
    assert api.paths() == ["/api/profiles"]


def test_events_still_share_attributions_without_profiles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, updated: WindowedSource
) -> None:
    api = fake(monkeypatch)
    report = load(
        updated, environment(tmp_path), WINDOW, ["events", "event_attributions"]
    )
    assert report["events_rows"] == 3
    assert report["event_attributions_rows"] == 1
    assert set(api.paths()) == {"/api/events"}
