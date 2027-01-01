"""Meta Ads reads one window through dlt's REST client, against an offline
fake of the Graph API."""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit import windowed
from analytics_ingestion.meta_ads.fields import (
    INSIGHTS_SOURCE,
    OBJECTS_SOURCE,
)
from analytics_ingestion.meta_ads.source import windowed_source
from tests.duckdb_reads import source_rows
from tests.meta_fakes import Meta, Row, meta_error
from tests.source_environment import write_settings

# The account's Los Angeles days 29 to 31 October.
START = datetime(2026, 10, 30, tzinfo=UTC)
END = datetime(2026, 11, 1, tzinfo=UTC)
IN_WINDOW = "2026-10-30T10:00:00-0700"


def campaign(campaign_id: str, status: str = "ACTIVE", at: str = IN_WINDOW) -> Row:
    return {
        "id": campaign_id,
        "account_id": "1234",
        "name": f"Campaign {campaign_id}",
        "status": status,
        "effective_status": status,
        "daily_budget": "5000",
        "special_ad_categories": [],
        "updated_time": at,
    }


def ad(ad_id: str, status: str = "ACTIVE", creative: str = "c1") -> Row:
    return {
        "id": ad_id,
        "campaign_id": "1",
        "adset_id": "11",
        "name": f"Ad {ad_id}",
        "status": status,
        "effective_status": status,
        "creative": {"id": creative},
        "updated_time": IN_WINDOW,
    }


def insight(ad_id: str, day: str, spend: str = "12.34", purchases: str = "2") -> Row:
    return {
        "ad_id": ad_id,
        "adset_id": "11",
        "campaign_id": "1",
        "account_id": "1234",
        "date_start": day,
        "date_stop": day,
        "account_currency": "USD",
        "spend": spend,
        "impressions": "1000",
        "clicks": "25",
        "ctr": "2.5",
        "actions": [
            {"action_type": "link_click", "value": "20", "1d_click": "20"},
            {
                "action_type": "purchase",
                "value": purchases,
                "1d_click": "1",
                "7d_click": purchases,
                "1d_view": "1",
            },
        ],
        "action_values": [
            {"action_type": "purchase", "value": "150.5", "7d_click": "150.5"}
        ],
        "video_p25_watched_actions": [{"action_type": "video_view", "value": "40"}],
        "video_thruplay_watched_actions": [
            {"action_type": "video_view", "value": "12"}
        ],
        "video_avg_time_watched_actions": [
            {"action_type": "video_view", "value": "4.5"}
        ],
    }


def fixture() -> Meta:
    return Meta(
        {
            "campaigns": [
                campaign("1"),
                campaign("2", "ARCHIVED"),
                campaign("3", "PAUSED"),
                campaign("4", at="2026-10-29T16:59:59-0700"),
            ],
            "adsets": [
                {
                    "id": "11",
                    "campaign_id": "1",
                    "targeting": {"geo_locations": {"countries": ["US"]}},
                    "updated_time": IN_WINDOW,
                }
            ],
            "ads": [ad("101"), ad("102", "ARCHIVED")],
            "adimages": [
                {"id": "1234:abc", "hash": "abc", "name": "blanket.jpg", "width": 1080},
                {"id": "1234:old", "hash": "old", "name": "unused.jpg"},
            ],
            "advideos": [
                {"id": "v1", "title": "Blanket reel", "length": 15.2},
                {"id": "v_old", "title": "Unused reel", "length": 5.0},
            ],
            "insights": [
                insight("101", "2026-10-30"),
                insight("102", "2026-10-30", "0.50"),
                insight("101", "2026-10-31"),
                insight("101", "2026-11-01"),
            ],
        },
        objects={
            "c1": {
                "id": "c1",
                "object_story_spec": {"page_id": "9"},
                "image_hash": "abc",
                "video_id": "v1",
            },
        },
    )


def environment(root: Path, settings: Row | None = None) -> dict[str, str]:
    return write_settings(root, {"meta_ads": settings} if settings else None)


def load(
    root: Path,
    meta: Meta,
    window: tuple[datetime, datetime] = (START, END),
    source_name: str = OBJECTS_SOURCE,
) -> windowed.Metadata:
    return windowed.load(
        windowed_source(source_name, lambda: meta), environment(root), window
    )


def rows(
    root: Path, sql: str, source_name: str = OBJECTS_SOURCE
) -> list[tuple[object, ...]]:
    return source_rows(root, source_name, sql)


def test_reads_every_page_of_the_objects_changed_in_the_window(
    tmp_path: Path,
) -> None:
    meta = fixture()

    report = load(tmp_path, meta, source_name=OBJECTS_SOURCE)

    assert report["ad_accounts_rows"] == 1
    assert report["campaigns_rows"] == 3
    changed = [q for q in meta.query("campaigns") if "filtering" in q]
    assert [q.get("after") for q in changed] == [None, ["2"]]
    # Campaign 4 changed a second before the window.
    assert rows(
        tmp_path, "select id, status from raw_meta_ads_objects.campaigns order by id"
    ) == [("1", "ACTIVE"), ("2", "ARCHIVED"), ("3", "PAUSED")]
    assert rows(
        tmp_path, "select id, creative_id from raw_meta_ads_objects.ads order by id"
    ) == [("101", "c1"), ("102", "c1")]
    assert rows(
        tmp_path, "select currency, timezone_name from raw_meta_ads_objects.ad_accounts"
    ) == [("USD", "America/Los_Angeles")]
    first = meta.requests[0]
    assert first.headers["Authorization"] == "Bearer secret-token"
    assert "secret-token" not in (first.url or "")


def test_throttled_window_fails_with_meta_message(tmp_path: Path) -> None:
    throttled = fixture()
    throttled.errors["insights"] = (
        400,
        json.dumps(
            {
                "error": {
                    "message": "(#17) User request limit reached",
                    "type": "OAuthException",
                    "code": 17,
                    "error_subcode": 2446079,
                    "fbtrace_id": "trace1",
                }
            }
        ),
    )
    with pytest.raises(PipelineStepFailed) as raised:
        _ = load(tmp_path, throttled, source_name=INSIGHTS_SOURCE)
    message = str(meta_error(raised.value))
    assert "User request limit reached" in message
    assert "throttling" in message
    assert "secret-token" not in message


def test_unreadable_error_reports_the_status(tmp_path: Path) -> None:
    with pytest.raises(PipelineStepFailed) as raised:
        _ = load(
            tmp_path,
            Meta(errors={"campaigns": (502, "<html>bad gateway</html>")}),
            source_name=OBJECTS_SOURCE,
        )
    assert str(meta_error(raised.value)) == "Meta API returned HTTP 502"
