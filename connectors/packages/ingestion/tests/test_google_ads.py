"""Google Ads window and snapshot tests against an offline fake of REST v26."""

from collections import Counter
from datetime import UTC, date, datetime
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from analytics_ingestion.google_ads import source
from analytics_ingestion.google_ads.source import GoogleAdsError
from analytics_ingestion.google_ads.tables import REPORTS, TABLES
from analytics_ingestion.kit.google import (
    service_account_credentials as real_credentials,
)
from tests.client_files import attach_only
from tests.conftest import ThrottledAdapter
from tests.google_ads_fakes import (
    ACCESS_TOKEN,
    HOST,
    NOT_APPROVED,
    GoogleAds,
    Row,
    ad,
    campaign,
    daily,
    environment,
    metrics,
    read,
    rows,
)
from tests.source_environment import CUSTOMER, SETTINGS, write_settings

NOT_A_KEY = {"private_key": "not a key"}
MANAGER = "9876543210"
SEARCH = f"/v26/customers/{CUSTOMER}/googleAds:search"


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, str]:
    return environment(tmp_path, monkeypatch)


def test_a_window_reads_every_snapshot_table_and_each_reports_days(
    tmp_path: Path, env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    google = GoogleAds(
        entities={
            "customer": [
                {
                    "customer": {
                        "id": CUSTOMER,
                        "currencyCode": "USD",
                        "timeZone": "America/New_York",
                    }
                }
            ],
            "campaign": [campaign("1"), campaign("2"), campaign("3", "REMOVED")],
            "ad_group": [{"adGroup": {"id": "11"}, "campaign": {"id": "1"}}],
            "ad_group_ad": [ad("11", "111")],
        },
        report=daily("1"),
    ).install(throttled_adapter)

    report = read(env)

    assert report["customer_rows"] == 1
    assert report["campaigns_rows"] == 3
    assert report["ad_groups_rows"] == 1
    assert report["ads_rows"] == 1
    # 1 to 4 November, end excluded, is three days.
    assert report["campaign_daily_rows"] == 3
    for key, n in Counter(q.resource for q in REPORTS.values()).items():
        assert google.windows(key) == [("2026-11-01", "2026-11-03")] * n
    first = google.requests[0]
    assert first.method == "POST"
    assert urlsplit(first.url or "").hostname == HOST
    assert urlsplit(first.url or "").path == SEARCH
    assert first.headers["Authorization"] == f"Bearer {ACCESS_TOKEN}"
    # Google retired developer tokens; access comes from the Cloud project.
    assert "developer-token" not in first.headers
    assert "login-customer-id" not in first.headers
    # Removed campaigns load with their status; three rows span two pages.
    assert rows(
        tmp_path,
        "select customer_id, campaign_id, status, budget_amount_micros "
        "from raw_google_ads.campaigns order by campaign_id",
    ) == [
        (CUSTOMER, "1", "ENABLED", "50000000"),
        (CUSTOMER, "2", "ENABLED", "50000000"),
        (CUSTOMER, "3", "REMOVED", "50000000"),
    ]
    assert rows(
        tmp_path,
        "select campaign_id, date, cost_micros, conversions, conversions_value, "
        "all_conversions from raw_google_ads.campaign_daily order by date limit 1",
    ) == [("1", "2026-11-01", "1500000", "1.5", "42.25", None)]


@pytest.mark.parametrize(
    ("window", "expected"),
    [
        # The upper bound at local midnight excludes the following day.
        (
            (
                datetime(2026, 11, 20, 8, tzinfo=UTC),
                datetime(2026, 11, 21, 8, tzinfo=UTC),
            ),
            ("2026-11-20", "2026-11-20"),
        ),
        # A partial day still needs a report.
        (
            (
                datetime(2026, 11, 20, 8, tzinfo=UTC),
                datetime(2026, 11, 20, 17, 30, tzinfo=UTC),
            ),
            ("2026-11-20", "2026-11-20"),
        ),
        # At 03:00 UTC it is still the previous evening in Los Angeles.
        (
            (
                datetime(2026, 11, 20, 3, tzinfo=UTC),
                datetime(2026, 11, 21, 3, tzinfo=UTC),
            ),
            ("2026-11-19", "2026-11-20"),
        ),
        # The clocks turn back. These 25 hours are one report day.
        (
            (
                datetime(2026, 11, 1, 7, tzinfo=UTC),
                datetime(2026, 11, 2, 8, tzinfo=UTC),
            ),
            ("2026-11-01", "2026-11-01"),
        ),
    ],
    ids=["midnight", "partial-day", "cross-midnight", "fall-back"],
)
def test_gaql_selects_the_days_the_window_touches_in_the_account_zone(
    env: dict[str, str],
    throttled_adapter: ThrottledAdapter,
    window: tuple[datetime, datetime],
    expected: tuple[str, str],
) -> None:
    google = GoogleAds(report=daily("1")).install(throttled_adapter)
    _ = read(env, window, tables=["campaign_daily"], time_zone="America/Los_Angeles")
    assert google.windows("campaign") == [expected]


def test_only_the_tables_asked_for_are_read(
    env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    google = GoogleAds(report=daily("1")).install(throttled_adapter)

    report = read(env, tables=["campaign_daily"])

    assert google.resources() == {"campaign"}
    assert google.windows("campaign") == [("2026-11-01", "2026-11-03")]
    assert report["campaign_daily_rows"] == 3
    assert "campaigns_rows" not in report


def test_reading_a_window_again_replaces_its_days_and_the_snapshots(
    tmp_path: Path, env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    google = GoogleAds(
        entities={"campaign": [campaign("1"), campaign("2")]},
        report=daily("1", "2"),
    ).install(throttled_adapter)
    _ = read(env)

    google.entities = {"campaign": [campaign("1", "PAUSED")]}
    google.report = daily("1", "2", cost="2000000")
    _ = read(env)

    assert rows(
        tmp_path,
        "select count(*), count(distinct (campaign_id, date)), "
        "count(*) filter (where cost_micros = '2000000') "
        "from raw_google_ads.campaign_daily",
    ) == [(6, 6, 6)]
    # A snapshot is the account as of the last read.
    assert rows(
        tmp_path, "select campaign_id, status from raw_google_ads.campaigns"
    ) == [("1", "PAUSED")]


def test_nested_lists_and_omitted_fields_are_kept_as_text(
    tmp_path: Path, env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    _ = GoogleAds(entities={"ad_group_ad": [ad("11", "111"), ad("12", "111")]}).install(
        throttled_adapter
    )
    _ = read(env)
    # An ad ID is unique only within its ad group.
    urls = '["https://example.com/a", "https://example.com/b"]'
    assert rows(
        tmp_path,
        "select ad_group_id, ad_id, final_urls, approval_status, ad_name "
        "from raw_google_ads.ads order by ad_group_id",
    ) == [("11", "111", urls, "APPROVED", None), ("12", "111", urls, "APPROVED", None)]
    columns = {
        str(name): str(kind)
        for name, kind in rows(
            tmp_path,
            "select column_name, data_type from information_schema.columns "
            "where table_schema = 'raw_google_ads' and table_name = 'ads'",
        )
    }
    assert columns["final_urls"] == "VARCHAR"
    assert "resource_name" not in columns


def test_every_report_selects_its_key_and_metrics(
    tmp_path: Path, env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    def report(resource: str, start: date, _end: date) -> list[Row]:
        day = {"date": start.isoformat(), "adNetworkType": "SEARCH"}
        common: Row = {"segments": day, "metrics": metrics("10")}
        answers: dict[str, list[Row]] = {
            "ad_group_ad": [
                {**common, "adGroup": {"id": "11"}, "adGroupAd": {"ad": {"id": "111"}}}
            ],
            "shopping_performance_view": [
                {
                    "campaign": {"id": "1"},
                    "segments": {**day, "productItemId": "sku-1"},
                    "metrics": metrics("10"),
                }
            ],
            "keyword_view": [
                {
                    **common,
                    "adGroup": {"id": "11"},
                    "adGroupCriterion": {
                        "criterionId": "77",
                        "keyword": {"text": "wool blanket", "matchType": "PHRASE"},
                    },
                }
            ],
            "geographic_view": [
                {
                    **common,
                    "campaign": {"id": "1"},
                    "geographicView": {
                        "countryCriterionId": "2840",
                        "locationType": "LOCATION_OF_PRESENCE",
                    },
                }
            ],
        }
        return answers.get(resource, [])

    google = GoogleAds(report=report).install(throttled_adapter)
    result = read(env)

    for name in ("ad_daily", "shopping_product_daily", "keyword_daily", "geo_daily"):
        assert result[f"{name}_rows"] == 1, name
    for query in google.queries():
        if "segments.date BETWEEN" in query:
            assert "metrics.cost_micros" in query
            shopping = "FROM shopping_performance_view" in query
            assert ("metrics.view_through_conversions" in query) != shopping
    assert rows(
        tmp_path,
        "select product_item_id, cost_micros "
        "from raw_google_ads.shopping_product_daily",
    ) == [("sku-1", "10")]
    assert rows(
        tmp_path,
        "select criterion_id, keyword_text, match_type "
        "from raw_google_ads.keyword_daily",
    ) == [("77", "wool blanket", "PHRASE")]
    assert rows(
        tmp_path,
        "select country_criterion_id, location_type from raw_google_ads.geo_daily",
    ) == [("2840", "LOCATION_OF_PRESENCE")]


def test_a_failed_request_fails_the_load_with_googles_reason(
    env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    _ = GoogleAds(denied=True).install(throttled_adapter)

    with pytest.raises(Exception, match="PERMISSION_DENIED") as error:
        _ = read(env)

    causes: list[BaseException] = []
    cause: BaseException | None = error.value
    while cause is not None:
        causes.append(cause)
        cause = cause.__cause__ or cause.__context__
    assert any(isinstance(c, GoogleAdsError) for c in causes)
    # Google's detail names the cause the top-level message hides.
    assert f"authorizationError={NOT_APPROVED}" in str(error.value)
    assert "only has Test access" in str(error.value)
    assert "request fixture-request" in str(error.value)
    assert ACCESS_TOKEN not in str(error.value)


def test_a_row_without_a_key_fails_the_load_before_anything_is_saved(
    tmp_path: Path, env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    def keyless(resource: str, start: date, end: date) -> list[Row]:
        found = daily("1")(resource, start, end)
        if found:
            del found[-1]["campaign"]
        return found

    google = GoogleAds(report=keyless).install(throttled_adapter)
    with pytest.raises(Exception, match="campaign_daily row has no campaign_id"):
        _ = read(env)

    # Nothing is left to block the next load.
    assert not attach_only(tmp_path / "state/google_ads/local").has_pending_data
    google.report = daily("1")
    assert read(env)["campaign_daily_rows"] == 3


def test_a_manager_login_is_sent_when_set(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, throttled_adapter: ThrottledAdapter
) -> None:
    settings = {**SETTINGS["google_ads"], "login_customer_id": MANAGER}
    env = environment(tmp_path, monkeypatch, settings)
    google = GoogleAds().install(throttled_adapter)

    _ = read(env)

    assert google.requests[0].headers["login-customer-id"] == MANAGER


def test_rate_limits_are_retried_with_a_timeout(
    env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    google = GoogleAds(statuses=[429]).install(throttled_adapter)

    report = read(env)

    assert report["campaigns_rows"] == 0
    # One retry in addition to one request per table.
    assert len(google.timeouts) == len(TABLES) + 1
    assert all(timeout is not None for timeout in google.timeouts)


@pytest.mark.parametrize(
    ("settings", "message"),
    [
        ({"customer_id": "123-456-7890", "service_account": {}}, "customer_id"),
        (
            {"customer_id": CUSTOMER, "login_customer_id": "x", "service_account": {}},
            "login_customer_id",
        ),
        ({"customer_id": CUSTOMER}, "service_account"),
        ({"customer_id": CUSTOMER, "service_account": NOT_A_KEY}, "service_account"),
    ],
)
def test_settings_are_checked_before_any_request(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    settings: dict[str, object],
    message: str,
) -> None:
    # This test reads the service account for real.
    assert source.service_account_credentials is real_credentials
    google = GoogleAds().install(throttled_adapter)
    env = write_settings(tmp_path, {"google_ads": settings})

    with pytest.raises(ValueError, match=rf"google_ads\.json.*{message}") as error:
        _ = read(env)

    assert "not a key" not in str(error.value)
    assert not google.requests


def test_every_table_is_created_even_when_empty(
    tmp_path: Path, env: dict[str, str], throttled_adapter: ThrottledAdapter
) -> None:
    _ = GoogleAds(entities={"campaign": [campaign("1")]}).install(throttled_adapter)

    _ = read(env)

    # Tables without rows still exist, so staging can read an empty account.
    assert rows(
        tmp_path,
        "select count(*) from information_schema.tables "
        "where table_schema = 'raw_google_ads' and table_name not like '_dlt%'",
    ) == [(len(TABLES),)]
