"""TikTok Ads reads one window of report days and every snapshot table,
against an offline fake of v1.3 behind dlt's own HTTP session."""

import json
from collections.abc import Callable, Collection, Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit

import pytest
import requests

from analytics_ingestion.kit.windowed import Metadata, load
from analytics_ingestion.tiktok_ads.reports import REPORTS
from analytics_ingestion.tiktok_ads.source import (
    REPORT,
    windowed,
)
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import raw_rows
from tests.source_environment import ADVERTISER, write_settings
from tests.source_environment import TIKTOK_TOKEN as TOKEN

HOST = "business-api.tiktok.com"
START = datetime(2026, 11, 13, tzinfo=UTC)
END = datetime(2026, 11, 21, tzinfo=UTC)
DATABASE = "state/tiktok_ads/local/tiktok_ads.duckdb"
Row = dict[str, object]
Report = Callable[[date, date], list[Row]]


def query(request: requests.PreparedRequest) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(urlsplit(request.url or "").query).items()}


def endpoint(request: requests.PreparedRequest) -> str:
    return urlsplit(request.url or "").path.removeprefix("/open_api/v1.3/")


def names(text: str) -> list[str]:
    """A JSON list of names, as TikTok's report parameters hold them."""
    return cast(list[str], json.loads(text))


def split(row: Row, dimensions: Sequence[str]) -> Row:
    """A fake daily row as a report with ``dimensions`` answers it: the hour
    starts the row's day, and any other breakdown is NONE."""
    found = cast(dict[str, object], row["dimensions"])
    day = found.get("stat_time_day")
    filled = {name: day if name == "stat_time_hour" else "NONE" for name in dimensions}
    return {
        **row,
        "dimensions": filled | {k: found[k] for k in dimensions if k in found},
    }


def nothing(_start: date, _end: date) -> list[Row]:
    return []


class TikTok:
    """Answers v1.3 GETs from in-memory pages through dlt's own session, so
    its retries and timeouts apply; ``code`` fails every request in the body."""

    def __init__(
        self,
        entities: dict[str, list[list[Row]]] | None = None,
        report: Report = nothing,
        page_size: int = 2,
        code: int = 0,
    ) -> None:
        self.entities = entities or {}
        self.report = report
        self.page_size = page_size
        self.code = code
        self.requests: list[requests.PreparedRequest] = []
        self.timeouts: list[object] = []

    def install(self, adapter: ThrottledAdapter) -> "TikTok":
        self.timeouts = adapter(HOST, self.answer)
        return self

    def answer(self, request: requests.PreparedRequest) -> str:
        self.requests.append(request)
        params = query(request)
        page = int(params["page"])
        if endpoint(request) == "report/integrated/get/":
            dimensions = names(params["dimensions"])
            rows = [
                split(row, dimensions)
                for row in self.report(
                    date.fromisoformat(params["start_date"]),
                    date.fromisoformat(params["end_date"]),
                )
            ]
            pages = [
                rows[i : i + self.page_size]
                for i in range(0, len(rows), self.page_size)
            ]
        else:
            pages = self.entities.get(endpoint(request), [])
        # Identities come under their own key; every other list under "list".
        selector = "identity_list" if endpoint(request) == "identity/get/" else "list"
        return json.dumps(
            {
                "code": self.code,
                "message": "OK" if self.code == 0 else "Too many requests",
                "request_id": "fixture",
                "data": {
                    selector: pages[page - 1] if page <= len(pages) else [],
                    "page_info": {"page": page, "total_page": len(pages)},
                },
            }
        )

    def report_ranges(self, table: str = REPORT) -> list[tuple[str, str]]:
        """Days of each request for ``table``, a report."""
        dimensions = list(REPORTS[table].dimensions)
        return [
            (query(r)["start_date"], query(r)["end_date"])
            for r in self.requests
            if endpoint(r) == "report/integrated/get/"
            and query(r)["page"] == "1"
            and names(query(r)["dimensions"]) == dimensions
        ]


def campaign(campaign_id: str, status: str = "ENABLE") -> Row:
    return {
        "campaign_id": campaign_id,
        "advertiser_id": ADVERTISER,
        "campaign_name": f"Campaign {campaign_id}",
        "operation_status": status,
        "budget": 50.0,
        "roas_bid": 0,  # Not kept.
    }


def ad_row(ad_id: str, day: date, spend: str = "1.50") -> Row:
    return {
        "dimensions": {"ad_id": ad_id, "stat_time_day": f"{day} 00:00:00"},
        "metrics": {"spend": spend, "impressions": "100", "clicks": "3"},
    }


def daily(*ads: str, spend: str = "1.50") -> Report:
    """One row per ad per day in every requested range."""

    def report(start: date, end: date) -> list[Row]:
        days = [start + timedelta(days=n) for n in range((end - start).days + 1)]
        return [ad_row(ad, day, spend) for day in days for ad in ads]

    return report


def read(
    env: dict[str, str],
    window: tuple[datetime, datetime] = (START, END),
    tables: Collection[str] | None = None,
    time_zone: str = "UTC",
) -> Metadata:
    return load(windowed(time_zone), env, window, tables)


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return raw_rows(root / DATABASE, sql)


def test_a_window_reads_every_entity_and_the_reports_days(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    tiktok = TikTok(
        entities={
            "campaign/get/": [[campaign("1"), campaign("2")], [campaign("3")]],
            "adgroup/get/": [[{"adgroup_id": "11", "campaign_id": "1"}]],
            "ad/get/": [[{"ad_id": "111", "adgroup_id": "11", "campaign_id": "1"}]],
        },
        report=daily("111"),
    ).install(throttled_adapter)

    report = read(write_settings(tmp_path))

    assert report["campaigns_rows"] == 3
    assert report["ad_groups_rows"] == 1
    assert report["ads_rows"] == 1
    # [13 Nov, 21 Nov) touches eight days.
    assert report["ad_daily_report_rows"] == 8
    assert tiktok.report_ranges() == [("2026-11-13", "2026-11-20")]
    first = tiktok.requests[0]
    assert first.headers["Access-Token"] == TOKEN
    assert query(first) == {
        "advertiser_id": ADVERTISER,
        "page_size": "1000",
        "page": "1",
        "filtering": '{"primary_status": "STATUS_ALL"}',
    }
    [report_request, *_] = [
        r for r in tiktok.requests if endpoint(r) == "report/integrated/get/"
    ]
    params = query(report_request)
    assert params["report_type"] == "BASIC"
    assert params["data_level"] == "AUCTION_AD"
    assert json.loads(params["dimensions"]) == ["ad_id", "stat_time_day"]
    assert "spend" in json.loads(params["metrics"])
    # Deleted ads' delivery stays in the report.
    assert json.loads(params["filtering"]) == [
        {
            "field_name": "ad_status",
            "filter_type": "IN",
            "filter_value": '["STATUS_ALL"]',
        }
    ]
    assert rows(
        tmp_path, "select campaign_id from raw_tiktok_ads.campaigns order by 1"
    ) == [("1",), ("2",), ("3",)]
    assert rows(
        tmp_path,
        "select advertiser_id, ad_id, stat_time_day, spend, impressions, likes "
        "from raw_tiktok_ads.ad_daily_report order by stat_time_day limit 1",
    ) == [(ADVERTISER, "111", "2026-11-13 00:00:00", "1.50", "100", None)]


def test_reading_a_window_again_replaces_its_days_and_the_snapshots(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    env = write_settings(tmp_path)
    _ = TikTok(
        entities={"campaign/get/": [[campaign("1"), campaign("2")]]},
        report=daily("111", "222"),
    ).install(throttled_adapter)
    _ = read(env)
    _ = TikTok(
        entities={"campaign/get/": [[campaign("1", "DELETE")]]},
        report=daily("111", "222", spend="2.00"),
    ).install(throttled_adapter)
    _ = read(env)

    assert rows(
        tmp_path,
        "select count(*), count(distinct (ad_id, stat_time_day)), "
        "count(*) filter (where spend = '2.00') from raw_tiktok_ads.ad_daily_report",
    ) == [(16, 16, 16)]
    assert rows(
        tmp_path, "select campaign_id, operation_status from raw_tiktok_ads.campaigns"
    ) == [("1", "DELETE")]


def test_an_in_body_error_fails_the_load_without_the_token(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    _ = TikTok(code=40100).install(throttled_adapter)
    with pytest.raises(Exception, match="returned code 40100") as error:
        _ = read(write_settings(tmp_path))
    assert TOKEN not in str(error.value)
