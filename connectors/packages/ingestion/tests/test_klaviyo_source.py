"""Klaviyo reads one window through dlt's REST client, against an offline fake."""

from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import (
    ACTIVITY,
    DEFINITIONS,
    WINDOW,
    FakeKlaviyo,
    Page,
    account,
    environment,
    fake,
    metric,
    query,
    rows,
)
from tests.source_environment import KLAVIYO_KEY as KEY


def test_a_window_loads_every_table(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    klaviyo = fake(monkeypatch)

    report = load(KLAVIYO, environment(tmp_path), WINDOW)

    assert {name: report[f"{name}_rows"] for name in ("metrics", "list_members")} == {
        "metrics": 3,
        "list_members": 2,
    }
    first = klaviyo.requests[0]
    assert first.headers["Authorization"] == f"Klaviyo-API-Key {KEY}"
    assert first.headers["revision"] == "2026-10-15"
    assert query(klaviyo, "/api/metrics")["fields[metric]"] == [
        "name,created,updated,integration"
    ]
    assert query(klaviyo, "/api/mapped-metrics")["include"] == ["metric,custom-metric"]
    assert rows(
        tmp_path,
        "select id, name, integration::json->>'name' from raw_klaviyo.metrics "
        "order by id",
    ) == [
        ("M1", "Opened Email", "Klaviyo"),
        ("M2", "Opened Email", "Klaviyo"),
        ("M3", "Opened Email", "Klaviyo"),
    ]
    assert rows(
        tmp_path,
        "select id, metric_id, custom_metric_id from raw_klaviyo.mapped_metrics "
        "order by id",
    ) == [("added_to_cart", None, None), ("revenue", "M3", None)]
    assert rows(tmp_path, "select id, timezone from raw_klaviyo.account") == [
        ("AbC123", "America/Denver")
    ]
    assert {
        name
        for (name,) in rows(
            tmp_path,
            "select table_name from information_schema.tables "
            "where table_schema = 'raw_klaviyo' and table_name not like '_dlt%'",
        )
    } == DEFINITIONS | ACTIVITY


def test_an_empty_table_is_still_created(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = FakeKlaviyo({"accounts": [[account()]]}).install(monkeypatch)
    _ = load(KLAVIYO, environment(tmp_path), WINDOW)
    assert rows(tmp_path, "select count(*) from raw_klaviyo.custom_metrics") == [(0,)]
    assert rows(tmp_path, "select count(*) from raw_klaviyo.events") == [(0,)]


def test_campaign_values_count_the_one_placed_order_metric_without_a_setting(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = environment(tmp_path, {"api_key": KEY})
    klaviyo = fake(monkeypatch, metrics=[[metric("M1"), metric("M9", "Placed Order")]])
    _ = load(KLAVIYO, env, WINDOW, ["campaign_values"])
    [values] = klaviyo.posted()
    assert values["conversion_metric_id"] == "M9"
    assert values["timeframe"] == {"key": "last_365_days"}
    assert rows(
        tmp_path,
        "select campaign_message_id, recipients, conversion_value, opens "
        "from raw_klaviyo.campaign_values",
    ) == [("CM1", 100.0, 42.5, None)]

    twice: list[Page] = [[metric("M8", "Placed Order"), metric("M9", "Placed Order")]]
    _ = fake(monkeypatch, metrics=twice)
    with pytest.raises(PipelineStepFailed, match="conversion_metric_id"):
        _ = load(KLAVIYO, env, WINDOW, ["campaign_values"])
