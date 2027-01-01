"""Verify Acme's 2-year seasonal fixture, Loop Returns, Paid Ads, Blended, and Inventory marts."""

import json
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest
from acme_seed.load import SOURCES, open_warehouse
from dbt_build import acme_lake


@pytest.fixture(scope="module")
def lake(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Seed and build the full ~2-year Acme lake once for this test module."""
    now = datetime(2026, 12, 2, 18, tzinfo=UTC)
    return acme_lake(tmp_path_factory.mktemp("acme_demo"), now)


def cells(lake: Path, sql: str) -> list[str]:
    """Every value the query returns, row by row, as text."""
    with open_warehouse(lake, read_only=True) as conn:
        return [str(value) for row in conn.execute(sql).fetchall() for value in row]


def numbers(lake: Path, sql: str) -> list[Decimal]:
    """Every value the query returns, row by row. A missing value raises."""
    return [Decimal(value) for value in cells(lake, sql)]


def test_staging_contract_and_warehouse_alignment(lake: Path) -> None:
    """The pinned toolkit's staging tables are all seeded and staged, and every source covered."""
    client = Path(__file__).resolve().parents[3] / "fixtures/client"
    contract = json.loads((client / "generator/staging-contract.json").read_text(encoding="utf8"))
    pin = f"TOOLKIT_VERSION={contract['toolkit_version']}"
    assert pin in (client / "toolkit.env").read_text(encoding="utf8").splitlines()
    tables = set(contract["staging"])
    views = {path.stem for path in (client / "transform/models/staging").rglob("*.sql")}
    assert views == tables
    with open_warehouse(lake, read_only=True) as conn:
        staged = {
            str(row[0])
            for row in conn.execute(
                "select table_name from information_schema.tables"
                " where table_schema = 'acme_staging'"
            ).fetchall()
        }
        assert staged == tables
        cov = {
            str(row[0])
            for row in conn.execute("select source from lake.pipelines.coverage").fetchall()
        }
        assert len(cov) == 15
        assert cov == set(SOURCES)


def test_two_year_seasonality_and_calendar_events(lake: Path) -> None:
    """Orders span from Nov 2024 through Dec 2026 with holiday spikes and June 10 outage dip."""
    first, last = cells(
        lake,
        "select min(order_date), max(order_date) from lake.acme_staging.stg_shopify_orders__orders",
    )
    assert first == "2024-11-01"
    assert last >= "2026-12-01"

    q4, q1 = numbers(
        lake,
        "select avg(orders_count) filter (where month(day_date) in (11, 12)),"
        " avg(orders_count) filter (where month(day_date) in (1, 2))"
        " from lake.marts.fct_blended_daily where day_date >= '2025-01-01'",
    )
    assert q4 > q1

    black_fridays = numbers(
        lake,
        "select orders_count from lake.marts.fct_blended_daily"
        " where day_date in ('2024-11-29', '2025-11-28', '2026-11-27') order by day_date",
    )
    assert len(black_fridays) == 3
    assert black_fridays[0] < black_fridays[1] < black_fridays[2]

    outage, next_day = numbers(
        lake,
        "select orders_count from lake.marts.fct_blended_daily"
        " where day_date in ('2026-06-10', '2026-06-11') order by day_date",
    )
    assert outage * 2 < next_day


def test_loop_returns_retention_and_upsell_revenue(lake: Path) -> None:
    """Loop returns join cleanly to Shopify orders and retain value via exchanges and credit."""
    returns, unmatched, returned, retained, upsell = numbers(
        lake,
        "select count(*), count(*) filter (where sales_channel is null),"
        " sum(return_total_amount), sum(retained_revenue_amount), sum(upsell_amount)"
        " from lake.marts.fct_loop_returns",
    )
    assert returns > 0
    assert unmatched == 0
    assert Decimal("0.25") < retained / returned < Decimal("0.70")
    assert upsell > 0

    outcomes = cells(lake, "select distinct return_outcome from lake.marts.fct_loop_returns")
    assert set(outcomes) == {"exchange", "gift_card", "refund"}

    january, april = numbers(
        lake,
        "select count(*) filter (where month(created_at) = 1),"
        " count(*) filter (where month(created_at) = 4)"
        " from lake.marts.fct_loop_returns where year(created_at) = 2025",
    )
    assert january > april


def test_paid_ads_blended_and_search_marts(lake: Path) -> None:
    """Paid ads, Meta placements, Google keywords, and blended MER stay calibrated."""
    platforms = cells(lake, "select distinct platform from lake.marts.fct_paid_ads_daily")
    assert set(platforms) == {"Meta", "Google", "TikTok"}
    assert numbers(
        lake,
        "select (select count(distinct placement_label) from lake.marts.fct_meta_placements_daily),"
        " (select count(distinct keyword_text) from lake.marts.fct_google_search_daily)",
    ) == [5, 14]

    q4_cpm, q1_cpm = numbers(
        lake,
        "select sum(spend) filter (where month(report_date) in (11, 12)) * 1000.0"
        " / sum(impressions) filter (where month(report_date) in (11, 12)),"
        " sum(spend) filter (where month(report_date) in (1, 2)) * 1000.0"
        " / sum(impressions) filter (where month(report_date) in (1, 2))"
        " from lake.marts.fct_paid_ads_daily where platform = 'Meta'",
    )
    assert q4_cpm > q1_cpm

    revenue, spend, contribution, new_customer_cost = numbers(
        lake,
        "select sum(net_revenue), sum(total_ad_spend), sum(gross_profit - total_ad_spend),"
        " sum(total_ad_spend) / nullif(sum(new_customer_orders), 0)"
        " from lake.marts.fct_blended_daily",
    )
    assert Decimal("2.8") < revenue / spend < Decimal("6.5")
    assert contribution > 0
    assert new_customer_cost > 0


def test_inventory_snapshot_covers_locations_and_statuses(lake: Path) -> None:
    """Inventory snapshot reports all 3 locations and all 4 reorder health buckets."""
    locations = cells(lake, "select distinct location_name from lake.marts.fct_inventory_snapshot")
    assert len(locations) == 3
    statuses = cells(lake, "select distinct stock_status from lake.marts.fct_inventory_snapshot")
    assert set(statuses) == {"Out of Stock", "Low Stock (<14d)", "Healthy", "Overstock (>120d)"}
    negative = numbers(
        lake,
        "select count(*) from lake.marts.fct_inventory_snapshot"
        " where available_quantity < 0 or on_hand_quantity < 0",
    )
    assert negative == [0]
