"""Klaviyo profiles selected by update time instead of conversion events."""

from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit.windowed import WindowedSource, load, pipeline
from analytics_ingestion.klaviyo.source import KLAVIYO
from analytics_ingestion.klaviyo.source_declaration import SOURCE
from tests.client_files import client
from tests.klaviyo_fakes import (
    WINDOW,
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


def test_selection_survives_a_refused_first_extract(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, updated: WindowedSource
) -> None:
    env = environment(tmp_path)
    _ = fake(
        monkeypatch,
        profiles=[
            [record("profile", "P1", updated="2026-11-10T10:00:00Z", created="bad")]
        ],
    )
    with pytest.raises(PipelineStepFailed):
        _ = load(updated, env, WINDOW, ["profiles"])
    assert pipeline("klaviyo", env).has_pending_data
    _ = fake(
        monkeypatch,
        profiles=[[record("profile", "P1", updated="2026-11-10T10:00:00Z")]],
    )
    _ = load(updated, env, WINDOW, ["profiles"])
    _ = load(updated, env, WINDOW, ["profiles"])
    with pytest.raises(ValueError, match="load_updated_profiles"):
        _ = load(KLAVIYO, env, WINDOW, ["events"])


def test_pending_updates_cannot_be_replayed_as_conversion_profiles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, updated: WindowedSource
) -> None:
    def unavailable(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("destination unavailable")

    env = environment(tmp_path)
    api = fake(
        monkeypatch,
        profiles=[[record("profile", "P2", updated="2026-11-10T10:00:00Z")]],
    )
    with monkeypatch.context() as patch:
        patch.setattr(Pipeline, "load", unavailable)
        with pytest.raises(RuntimeError, match="destination unavailable"):
            _ = load(updated, env, WINDOW, ["profiles"])
    assert pipeline("klaviyo", env).has_pending_data
    with pytest.raises(ValueError, match="load_updated_profiles"):
        _ = load(KLAVIYO, env, WINDOW, ["events"])
    assert pipeline("klaviyo", env).has_pending_data
    assert api.paths() == ["/api/profiles"]
    _ = load(updated, env, WINDOW, ["events"])
    assert rows(tmp_path, "select id from raw_klaviyo.profiles") == [("P2",)]


def test_cannot_adopt_tables_without_their_pipeline_state(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, updated: WindowedSource
) -> None:
    env = environment(tmp_path)
    api = fake(monkeypatch)
    with pipeline("klaviyo", env).sql_client() as client_db:
        client_db.create_dataset()
        _ = client_db.execute_sql("create table raw_klaviyo.profiles (id varchar)")
    with pytest.raises(ValueError, match="load_updated_profiles"):
        _ = load(updated, env, WINDOW, ["events"])
    assert not api.requests
