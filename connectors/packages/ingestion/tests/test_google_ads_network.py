"""Network reporting must not change the daily ad report's grain."""

from datetime import date
from pathlib import Path

import pytest

from tests.conftest import ThrottledAdapter
from tests.google_ads_fakes import GoogleAds, Row, environment, metrics, read, rows


def test_one_ad_serves_on_two_networks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, throttled_adapter: ThrottledAdapter
) -> None:
    env = environment(tmp_path, monkeypatch)

    def report(resource: str, start: date, _end: date) -> list[Row]:
        assert resource == "ad_group_ad"
        return [
            {
                "segments": {"date": start.isoformat(), "adNetworkType": network},
                "adGroup": {"id": "11"},
                "adGroupAd": {"ad": {"id": "111"}},
                "metrics": metrics(cost),
            }
            for network, cost in (("SEARCH", "10"), ("CONTENT", "20"))
        ]

    google = GoogleAds(report=report).install(throttled_adapter)
    _ = read(env, tables=("ad_network_daily",))
    assert google.windows("ad_group_ad") == [("2026-11-01", "2026-11-03")]
    assert all("segments.ad_network_type" in query for query in google.queries())
    assert rows(
        tmp_path,
        "select ad_network_type, cost_micros from raw_google_ads.ad_network_daily "
        "order by 1",
    ) == [("CONTENT", "20"), ("SEARCH", "10")]
