"""Verify Acme's 2-year seasonal fixture, Loop Returns, Paid Ads, Blended, and Inventory marts."""

import json
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path

import pytest
from acme_seed.load import SOURCES, open_lake, seed
from dbt_build import build_models

NOW = datetime(2026, 12, 2, 18, tzinfo=UTC)
EXPECTED_COVERAGE_SOURCES = 15
EXPECTED_LOCATIONS = 3
EXPECTED_PLACEMENTS = 5
EXPECTED_KEYWORDS = 14
MIN_MER = Decimal("2.8")
MAX_MER = Decimal("6.5")
MIN_RETENTION_RATE = Decimal("0.25")
MAX_RETENTION_RATE = Decimal("0.70")
EXPECTED_OUTCOMES = {"exchange", "gift_card", "refund"}
EXPECTED_PLATFORMS = {"Meta", "Google", "TikTok"}
EXPECTED_STOCK_STATUSES = {"Out of Stock", "Low Stock (<14d)", "Healthy", "Overstock (>120d)"}
EXPECTED_START_DATE = date(2024, 11, 1)
EXPECTED_END_MIN = date(2026, 12, 1)
OUTAGE_DAY = date(2026, 6, 10)
NORMAL_JUNE_DAY = date(2026, 6, 11)
BLACK_FRIDAY_2024 = date(2024, 11, 29)
BLACK_FRIDAY_2025 = date(2025, 11, 28)
BLACK_FRIDAY_2026 = date(2026, 11, 27)


@pytest.fixture(scope="module")
def lake(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Seed and build the full ~2-year Acme lake once for this test module."""
    root = tmp_path_factory.mktemp("acme_demo")
    seed(root / "lake", NOW)
    build_models(root / "lake", root / "target")
    return root / "lake"


def test_staging_contract_and_ducklake_alignment(lake: Path) -> None:
    """The pinned toolkit's staging tables are all seeded and staged, and every source covered."""
    client = Path(__file__).resolve().parents[3] / "fixtures/client"
    contract = json.loads((client / "generator/staging-contract.json").read_text(encoding="utf8"))
    pin = f"TOOLKIT_VERSION={contract['toolkit_version']}"
    assert pin in (client / "toolkit.env").read_text(encoding="utf8").splitlines()
    tables = set(contract["staging"])
    views = {path.stem for path in (client / "transform/models/staging").rglob("*.sql")}
    assert views == tables
    with open_lake(lake, read_only=True) as conn:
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
        assert len(cov) == EXPECTED_COVERAGE_SOURCES
        assert cov == set(SOURCES)


def test_two_year_seasonality_and_calendar_events(lake: Path) -> None:
    """Orders span from Nov 2024 through Dec 2026 with holiday spikes and June 10 outage dip."""
    with open_lake(lake, read_only=True) as conn:
        bounds = conn.execute(
            "select min(order_date), max(order_date)"
            " from lake.acme_staging.stg_shopify_orders__orders"
        ).fetchone()
        assert bounds is not None
        assert bounds[0] == EXPECTED_START_DATE
        assert bounds[1] >= EXPECTED_END_MIN

        seasonal = conn.execute(
            """
            select
                avg(orders_count) filter (where extract('month' from day_date) in (11, 12))
                    as q4_avg,
                avg(orders_count) filter (where extract('month' from day_date) in (1, 2))
                    as q1_avg
            from lake.marts.fct_blended_daily
            where day_date >= date '2025-01-01'
            """
        ).fetchone()
        assert seasonal is not None
        assert float(seasonal[0]) > float(seasonal[1])

        bf = {
            row[0]: int(row[1])
            for row in conn.execute(
                """
                select day_date, orders_count
                from lake.marts.fct_blended_daily
                where day_date in (date '2024-11-29', date '2025-11-28', date '2026-11-27')
                """
            ).fetchall()
        }
        assert bf[BLACK_FRIDAY_2024] < bf[BLACK_FRIDAY_2025] < bf[BLACK_FRIDAY_2026]

        jun = {
            row[0]: int(row[1])
            for row in conn.execute(
                """
                select day_date, orders_count
                from lake.marts.fct_blended_daily
                where day_date in (date '2026-06-10', date '2026-06-11')
                """
            ).fetchall()
        }
        assert jun[OUTAGE_DAY] * 2 < jun[NORMAL_JUNE_DAY]


def test_loop_returns_retention_and_upsell_revenue(lake: Path) -> None:
    """Loop returns join cleanly to Shopify orders and retain value via exchanges and credit."""
    with open_lake(lake, read_only=True) as conn:
        summary = conn.execute(
            """
            select
                count(*),
                count(*) filter (where sales_channel is null) as unmatched_orders,
                sum(return_total_amount),
                sum(retained_revenue_amount),
                sum(upsell_amount)
            from lake.marts.fct_loop_returns
            """
        ).fetchone()
        assert summary is not None
        total_returns, unmatched, return_total, retained_total, upsell_total = summary
        assert total_returns > 0
        assert unmatched == 0
        retention_rate = Decimal(retained_total) / Decimal(return_total)
        assert MIN_RETENTION_RATE < retention_rate < MAX_RETENTION_RATE
        assert Decimal(upsell_total) > Decimal(0)

        outcomes = {
            str(row[0])
            for row in conn.execute(
                "select distinct return_outcome from lake.marts.fct_loop_returns"
            ).fetchall()
        }
        assert outcomes == EXPECTED_OUTCOMES

        winter_wave = conn.execute(
            """
            select
                count(*) filter (where extract('month' from created_at) = 1),
                count(*) filter (where extract('month' from created_at) = 4)
            from lake.marts.fct_loop_returns
            where created_at >= timestamp '2025-01-01' and created_at < timestamp '2026-01-01'
            """
        ).fetchone()
        assert winter_wave is not None
        assert int(winter_wave[0]) > int(winter_wave[1])


def test_paid_ads_blended_and_search_marts(lake: Path) -> None:
    """Paid ads, Meta placements, Google keywords, and blended MER stay calibrated."""
    with open_lake(lake, read_only=True) as conn:
        platforms = {
            str(row[0])
            for row in conn.execute(
                "select distinct platform from lake.marts.fct_paid_ads_daily"
            ).fetchall()
        }
        assert platforms == EXPECTED_PLATFORMS

        placements_row = conn.execute(
            "select count(distinct placement_label) from lake.marts.fct_meta_placements_daily"
        ).fetchone()
        assert placements_row == (EXPECTED_PLACEMENTS,)

        keywords_row = conn.execute(
            "select count(distinct keyword_text) from lake.marts.fct_google_search_daily"
        ).fetchone()
        assert keywords_row == (EXPECTED_KEYWORDS,)

        cpm_row = conn.execute(
            """
            select
                sum(spend) filter (where extract('month' from report_date) in (11, 12)) * 1000.0
                    / sum(impressions) filter (where extract('month' from report_date) in (11, 12)),
                sum(spend) filter (where extract('month' from report_date) in (1, 2)) * 1000.0
                    / sum(impressions) filter (where extract('month' from report_date) in (1, 2))
            from lake.marts.fct_paid_ads_daily
            where platform = 'Meta'
            """
        ).fetchone()
        assert cpm_row is not None
        assert float(cpm_row[0]) > float(cpm_row[1])

        blended_row = conn.execute(
            """
            select
                sum(net_revenue),
                sum(total_ad_spend),
                sum(gross_profit - total_ad_spend),
                sum(total_ad_spend) / nullif(sum(new_customer_orders), 0)
            from lake.marts.fct_blended_daily
            """
        ).fetchone()
        assert blended_row is not None
        net_rev, spend, contrib, ncac = blended_row
        mer = Decimal(net_rev) / Decimal(spend)
        assert MIN_MER < mer < MAX_MER
        assert Decimal(contrib) > Decimal(0)
        assert Decimal(ncac) > Decimal(0)


def test_inventory_snapshot_covers_locations_and_statuses(lake: Path) -> None:
    """Inventory snapshot reports all 3 locations and all 4 reorder health buckets."""
    with open_lake(lake, read_only=True) as conn:
        locations = {
            str(row[0])
            for row in conn.execute(
                "select distinct location_name from lake.marts.fct_inventory_snapshot"
            ).fetchall()
        }
        assert len(locations) == EXPECTED_LOCATIONS
        statuses = {
            str(row[0])
            for row in conn.execute(
                "select distinct stock_status from lake.marts.fct_inventory_snapshot"
            ).fetchall()
        }
        assert statuses == EXPECTED_STOCK_STATUSES
        negative = conn.execute(
            """
            select count(*)
            from lake.marts.fct_inventory_snapshot
            where available_quantity < 0 or on_hand_quantity < 0
            """
        ).fetchone()
        assert negative == (0,)
