"""ShopifyQL reports behind ``kit.windowed``: a window's shop-local days,
replaced whole, in a real offline DuckDB."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from analytics_ingestion.kit.windowed import Metadata
from analytics_ingestion.kit.windowed import load as load_window
from analytics_ingestion.shopify import report_source
from analytics_ingestion.shopify.client import ShopifyClient
from analytics_ingestion.shopify.errors import SourceError
from analytics_ingestion.shopify.pipeline import Row
from analytics_ingestion.shopify.report_source import windowed
from analytics_ingestion.shopify.reports import ReportKind
from tests.duckdb_reads import raw_rows
from tests.source_environment import write_settings

SHOP = "gid://shopify/Shop/1"
ZONE = ZoneInfo("America/Los_Angeles")
DAY = date(2026, 10, 12)


def midnight(day: date) -> datetime:
    return datetime.combine(day, datetime.min.time(), ZONE).astimezone(UTC)


class Reports:
    """Stands in for the ShopifyQL readers; rows by shop-local day."""

    def __init__(self, kind: ReportKind = "sessions") -> None:
        self.kind = kind
        self.shop = SHOP
        self.rows: dict[date, list[Row]] = {}
        self.reads: list[date] = []
        self.fail: date | None = None

    def facts(self, _client: ShopifyClient) -> tuple[str, ZoneInfo]:
        return self.shop, ZONE

    def read(
        self, _client: ShopifyClient, kind: ReportKind, day: date, _zone: ZoneInfo
    ) -> list[Row]:
        assert kind == self.kind
        self.reads.append(day)
        if self.fail == day:
            raise SourceError("fixture interrupted report")
        return self.rows.get(day, [])

    def currency(self, _client: ShopifyClient) -> str:
        return "USD"

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(report_source, "report_shop", self.facts)
        monkeypatch.setattr(report_source, "report_rows", self.read)
        monkeypatch.setattr(report_source, "shop_currency", self.currency)


def row(day: date = DAY, sessions: int = 3, device: str = "mobile") -> Row:
    return {
        "day": day,
        "hour": midnight(day),
        "device_type": device,
        "country_code": "US",
        "traffic_type": "direct",
        "marketing_channel": None,
        "is_bot": False,
        "sessions": sessions,
        "sessions_with_cart_additions": 1,
        "sessions_that_reached_checkout": 1,
        "sessions_that_completed_checkout": 1,
    }


def query(
    root: Path, sql: str, kind: ReportKind = "sessions"
) -> list[tuple[object, ...]]:
    source = f"shopify_{kind}"
    return raw_rows(root / "state" / source / "local" / f"{source}.duckdb", sql)


def load_days(
    root: Path, first: date, last: date, kind: ReportKind = "sessions"
) -> Metadata:
    """Load the window from ``first``'s shop midnight to ``last``'s end."""
    window = (midnight(first), midnight(last + timedelta(days=1)))
    return load_window(windowed(kind), write_settings(root), window)


def load(root: Path, day: date = DAY, kind: ReportKind = "sessions") -> Metadata:
    return load_days(root, day, day, kind)


def test_a_window_reads_every_shop_day_it_touches(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    reports = Reports()
    reports.install(monkeypatch)

    _ = load(tmp_path)
    # A UTC day straddles two Los Angeles days.
    utc_day = (datetime(2026, 10, 12, tzinfo=UTC), datetime(2026, 10, 13, tzinfo=UTC))
    _ = load_window(windowed("sessions"), write_settings(tmp_path), utc_day)

    assert reports.reads == [DAY, DAY - timedelta(days=1), DAY]


def test_costs_are_in_the_shops_currency(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    reports = Reports("costs")
    reports.install(monkeypatch)
    reports.rows[DAY] = [{"day": DAY, "sale_id": "gid://shopify/Sale/1", "cost": 2}]

    _ = load(tmp_path, kind="costs")

    assert query(
        tmp_path, "select currency_code from raw_shopify_costs.costs", "costs"
    ) == [("USD",)]


def test_a_failed_read_keeps_the_rows_already_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    reports = Reports()
    reports.install(monkeypatch)
    reports.rows[DAY] = [row()]
    _ = load(tmp_path)

    reports.fail = DAY
    with pytest.raises(Exception, match="interrupted"):
        _ = load(tmp_path)

    assert query(tmp_path, "select sessions from raw_shopify_sessions.sessions") == [
        (3,)
    ]
