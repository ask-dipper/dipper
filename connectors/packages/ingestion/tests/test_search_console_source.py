"""Google Search Console reads the Pacific days of one window and replaces
each day it reads, against an offline fake of the API behind dlt's own HTTP
session."""

from collections.abc import Collection
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from google.oauth2.credentials import Credentials

from analytics_ingestion.google_search_console import source as gsc
from analytics_ingestion.kit.windowed import Metadata
from analytics_ingestion.kit.windowed import load as load_window
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows
from tests.search_console_fakes import SITE_URL, TOKEN, FakeSearchConsole
from tests.source_environment import write_settings

# One Pacific day: 2026-07-22 00:00 to 24:00 in Los Angeles.
START = datetime(2026, 7, 22, 7, tzinfo=UTC)
END = datetime(2026, 7, 23, 7, tzinfo=UTC)
DATASET = "raw_google_search_console"


def load(
    env: dict[str, str],
    start: datetime,
    end: datetime,
    tables: Collection[str] | None = None,
) -> Metadata:
    return load_window(gsc.windowed(), env, (start, end), tables)


@pytest.fixture(autouse=True)
def token(monkeypatch: pytest.MonkeyPatch) -> None:
    """An unexpiring access token, so no test reaches Google's token endpoint."""

    def credentials(*_: object) -> Credentials:
        return Credentials(token=TOKEN)

    monkeypatch.setattr(gsc, "service_account_credentials", credentials)


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "google_search_console", sql)


def test_a_window_reads_every_report_page_for_its_pacific_days(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(gsc, "PAGE_SIZE", 2)
    api = FakeSearchConsole(rows_per_day=3).install(throttled_adapter)

    report = load(write_settings(tmp_path), START, END)

    assert report["site_daily_rows"] == report["query_daily_rows"] == 3
    assert report["page_daily_rows"] == report["search_appearance_daily_rows"] == 3
    assert report["sites_rows"] == report["sitemaps_rows"] == 1
    [site, *pages] = api.bodies(["date", "country", "device"])
    assert (site["startDate"], site["endDate"]) == ("2026-07-22", "2026-07-22")
    assert (site["aggregationType"], site["dataState"]) == ("byProperty", "all")
    # Two rows a page: 3 rows take a second page and an empty third.
    assert [body["startRow"] for body in [site, *pages]] == [0, 2, 4]
    assert api.bodies(["date", "page", "country", "device"])[0]["aggregationType"] == (
        "byPage"
    )
    assert api.bodies(["date", "query", "page", "country", "device"])
    assert api.tokens == {f"Bearer {TOKEN}"}
    assert rows(
        tmp_path,
        "select site_url, date, query, page, country, device, clicks, impressions, "
        f"position from {DATASET}.query_daily order by query limit 1",
    ) == [
        (
            SITE_URL,
            date(2026, 7, 22),
            "query-0",
            "page-0",
            "country-0",
            "device-0",
            0,
            10,
            1.5,
        )
    ]
    assert rows(
        tmp_path, f"select site_url, permission_level from {DATASET}.sites"
    ) == [(SITE_URL, "siteRestrictedUser")]
    assert rows(
        tmp_path,
        f"select site_url, path, errors, last_submitted from {DATASET}.sitemaps",
    ) == [
        (
            SITE_URL,
            "https://example.com/sitemap.xml",
            2,
            datetime(2026, 7, 1, 12, tzinfo=UTC),
        )
    ]


def test_a_long_report_reads_every_page_beside_short_ones(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """dlt reads the reports in turns, so each keeps its own place."""
    monkeypatch.setattr(gsc, "PAGE_SIZE", 2)
    _ = FakeSearchConsole(rows_per_day=1, queries_per_day=9).install(throttled_adapter)

    report = load(write_settings(tmp_path), START, END)

    assert report["query_daily_rows"] == 9
    assert report["site_daily_rows"] == report["page_daily_rows"] == 1
    assert report["search_appearance_daily_rows"] == 1
