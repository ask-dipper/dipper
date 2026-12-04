"""Google Ads objects, daily campaign/ad performance, keywords, shopping SKUs, and geo."""

from dataclasses import dataclass
from datetime import date, timedelta
from typing import TYPE_CHECKING

from acme_seed.dice import Dice
from acme_seed.plans import GROWTH_START, YEARLY_GROWTH, cyber_weekend, day_multiplier

if TYPE_CHECKING:
    from collections.abc import Iterator

    from acme_seed.rows import StagedRow

CUSTOMER_ID = "8801001001"


@dataclass(frozen=True)
class GoogleCampaignSpec:
    """Definition of a synthetic Google Ads campaign."""

    cid: str
    name: str
    channel_type: str
    daily_share: float
    cpc_base: float
    ctr_base: float
    roas_base: float


GOOGLE_CAMPAIGNS: tuple[GoogleCampaignSpec, ...] = (
    GoogleCampaignSpec("gc_01", "Brand Search Exact", "SEARCH", 0.22, 0.75, 0.115, 6.80),
    GoogleCampaignSpec(
        "gc_02", "Non-Brand Search Apparel & Gifts", "SEARCH", 0.28, 1.45, 0.042, 2.35
    ),
    GoogleCampaignSpec(
        "gc_03", "Performance Max All Products", "PERFORMANCE_MAX", 0.26, 0.92, 0.022, 3.75
    ),
    GoogleCampaignSpec(
        "gc_04", "Standard Shopping High Margin", "SHOPPING", 0.16, 0.85, 0.019, 3.90
    ),
    GoogleCampaignSpec("gc_05", "YouTube Demand Gen", "DEMAND_GEN", 0.08, 0.65, 0.009, 1.85),
)

KEYWORDS: tuple[tuple[str, str, str, str, float, float, float], ...] = (
    ("kw_01", "gag_01", "acme goods", "EXACT", 0.34, 0.65, 7.2),
    ("kw_02", "gag_01", "acme shop", "EXACT", 0.24, 0.72, 6.6),
    ("kw_03", "gag_01", "acme apparel", "PHRASE", 0.16, 0.82, 5.9),
    ("kw_04", "gag_01", "acme backpack", "PHRASE", 0.14, 0.88, 6.1),
    ("kw_05", "gag_01", "acme candle", "PHRASE", 0.12, 0.79, 6.4),
    ("kw_06", "gag_02", "organic cotton tee", "PHRASE", 0.16, 1.35, 2.65),
    ("kw_07", "gag_02", "heavyweight canvas tote", "PHRASE", 0.14, 1.28, 2.95),
    ("kw_08", "gag_02", "sustainable hoodie", "BROAD", 0.13, 1.62, 2.05),
    ("kw_09", "gag_02", "housewarming gift box", "PHRASE", 0.12, 1.48, 2.45),
    ("kw_10", "gag_02", "merino wool socks", "EXACT", 0.11, 1.18, 3.10),
    ("kw_11", "gag_02", "cotton throw blanket", "PHRASE", 0.10, 1.55, 2.25),
    ("kw_12", "gag_02", "minimalist travel bag", "BROAD", 0.09, 1.74, 1.85),
    ("kw_13", "gag_02", "stocking stuffers under 25", "PHRASE", 0.08, 1.15, 2.80),
    ("kw_14", "gag_02", "eco friendly gifts", "BROAD", 0.07, 1.52, 1.90),
)

SHOPPING_SKUS: tuple[tuple[str, float, float], ...] = (
    ("ACME-101-M", 0.16, 4.1),
    ("ACME-102-L", 0.15, 4.3),
    ("ACME-103", 0.13, 3.9),
    ("ACME-104-L/XL", 0.11, 3.4),
    ("ACME-105", 0.11, 4.2),
    ("ACME-106", 0.12, 4.5),
    ("ACME-107", 0.12, 3.8),
    ("ACME-108", 0.10, 3.2),
)

GEOS: tuple[tuple[str, str, float, float], ...] = (
    ("2840", "Location of Presence", 0.86, 1.04),
    ("2124", "Location of Presence", 0.09, 0.90),
    ("2826", "Location of Presence", 0.05, 0.72),
)


def _spend_multiplier(day: date) -> float:
    years = (day - GROWTH_START).days / 365.25
    base = 1.15 if date(2026, 10, 14) <= day <= date(2026, 10, 16) else day_multiplier(day)
    return (YEARLY_GROWTH**years) * (1.0 + (base - 1.0) * 0.6)


def google_object_rows() -> Iterator[StagedRow]:
    """Emit Google Ads customer, campaigns, ad groups, and ads."""
    yield (
        "stg_google_ads__customers",
        {
            "customer_id": CUSTOMER_ID,
            "customer_name": "Acme Goods Search",
            "currency_code": "USD",
            "time_zone": "America/New_York",
            "status": "ENABLED",
            "is_manager": False,
            "is_test_account": False,
        },
    )
    for idx, spec in enumerate(GOOGLE_CAMPAIGNS, start=1):
        yield (
            "stg_google_ads__campaigns",
            {
                "customer_id": CUSTOMER_ID,
                "campaign_id": spec.cid,
                "campaign_name": spec.name,
                "status": "ENABLED",
                "serving_status": "SERVING",
                "primary_status": "ELIGIBLE",
                "advertising_channel_type": spec.channel_type,
                "bidding_strategy_type": "MAXIMIZE_CONVERSION_VALUE",
                "budget_amount": f"{spec.daily_share * 300:.2f}",
            },
        )
        ag_id = f"gag_{idx:02d}"
        ag_type = "SEARCH_STANDARD" if spec.channel_type == "SEARCH" else spec.channel_type
        yield (
            "stg_google_ads__ad_groups",
            {
                "customer_id": CUSTOMER_ID,
                "ad_group_id": ag_id,
                "campaign_id": spec.cid,
                "ad_group_name": f"{spec.name} - Core",
                "status": "ENABLED",
                "ad_group_type": ag_type,
                "cpc_bid_amount": f"{spec.cpc_base:.2f}",
            },
        )
        for ad_idx in (1, 2):
            yield (
                "stg_google_ads__ads",
                {
                    "customer_id": CUSTOMER_ID,
                    "ad_group_id": ag_id,
                    "ad_id": f"gad_{idx:02d}_{ad_idx}",
                    "campaign_id": spec.cid,
                    "ad_name": f"{spec.name} RSA {ad_idx}",
                    "ad_type": "RESPONSIVE_SEARCH_AD"
                    if spec.channel_type == "SEARCH"
                    else spec.channel_type,
                    "status": "ENABLED",
                    "approval_status": "APPROVED",
                    "final_urls": '["https://acme.example.com/collections/all"]',
                },
            )


def _campaign_slice(
    spec: GoogleCampaignSpec, idx: int, day: date, mult: float
) -> Iterator[StagedRow]:
    day_str = day.isoformat()
    dice = Dice(("google", day, spec.cid))
    q4_cpc = 1.22 if day.month in {11, 12} else 1.0
    spend = round(92.0 * spec.daily_share * mult * dice.between("s", 0.86, 1.15), 2)
    cpc = spec.cpc_base * q4_cpc * dice.between("cpc", 0.90, 1.12)
    clicks = max(1, round(spend / cpc))
    imps = max(clicks, round(clicks / spec.ctr_base))
    roas = spec.roas_base * (1.22 if cyber_weekend(day) else 1.0) * dice.between("r", 0.85, 1.16)
    rev = round(spend * roas, 2)
    conv = round(rev / 88.0, 2)
    yield (
        "stg_google_ads__campaign_daily",
        {
            "customer_id": CUSTOMER_ID,
            "campaign_id": spec.cid,
            "report_date": day_str,
            "impressions": imps,
            "clicks": clicks,
            "cost_amount": f"{spend:.2f}",
            "conversions": f"{conv:.2f}",
            "conversions_value_amount": f"{rev:.2f}",
            "all_conversions": f"{conv * 1.08:.2f}",
            "all_conversions_value_amount": f"{rev * 1.08:.2f}",
            "view_through_conversions": round(conv * 0.15),
        },
    )
    ag_id = f"gag_{idx:02d}"
    for ad_idx, share in ((1, 0.62), (2, 0.38)):
        a_spend = round(spend * share, 2)
        a_rev = round(rev * share, 2)
        a_conv = round(conv * share, 2)
        yield (
            "stg_google_ads__ad_daily",
            {
                "customer_id": CUSTOMER_ID,
                "ad_group_id": ag_id,
                "ad_id": f"gad_{idx:02d}_{ad_idx}",
                "report_date": day_str,
                "impressions": max(1, round(imps * share)),
                "clicks": max(0, round(clicks * share)),
                "cost_amount": f"{a_spend:.2f}",
                "conversions": f"{a_conv:.2f}",
                "conversions_value_amount": f"{a_rev:.2f}",
                "all_conversions": f"{a_conv * 1.08:.2f}",
                "all_conversions_value_amount": f"{a_rev * 1.08:.2f}",
                "view_through_conversions": round(a_conv * 0.15),
            },
        )
    for geo_id, loc_type, share, eff in GEOS:
        g_rev = round(rev * share * eff, 2)
        g_conv = round(g_rev / 88.0, 2)
        yield (
            "stg_google_ads__geo_daily",
            {
                "customer_id": CUSTOMER_ID,
                "campaign_id": spec.cid,
                "country_criterion_id": geo_id,
                "location_type": loc_type,
                "report_date": day_str,
                "impressions": max(1, round(imps * share)),
                "clicks": max(0, round(clicks * share)),
                "cost_amount": f"{spend * share:.2f}",
                "conversions": f"{g_conv:.2f}",
                "conversions_value_amount": f"{g_rev:.2f}",
                "all_conversions": f"{g_conv:.2f}",
                "all_conversions_value_amount": f"{g_rev:.2f}",
                "view_through_conversions": round(g_conv * 0.1),
            },
        )


def google_daily_rows(first_day: date, last_day: date) -> Iterator[StagedRow]:
    """Emit daily Google Ads campaign, ad, keyword, shopping, and geo metrics."""
    day = first_day
    while day <= last_day:
        mult = _spend_multiplier(day)
        day_str = day.isoformat()
        for idx, spec in enumerate(GOOGLE_CAMPAIGNS, start=1):
            yield from _campaign_slice(spec, idx, day, mult)
        search_pool = 92.0 * 0.50 * mult
        for kw_id, ag_id, text, match_type, share, cpc, roas_base in KEYWORDS:
            dice = Dice(("kw", day, kw_id))
            k_spend = round(search_pool * share * 0.5 * dice.between("s", 0.82, 1.2), 2)
            k_clicks = max(1, round(k_spend / cpc))
            k_imps = max(k_clicks, round(k_clicks / (0.11 if ag_id == "gag_01" else 0.045)))
            k_rev = round(k_spend * roas_base * dice.between("r", 0.8, 1.25), 2)
            k_conv = round(k_rev / 85.0, 2)
            yield (
                "stg_google_ads__keyword_daily",
                {
                    "customer_id": CUSTOMER_ID,
                    "ad_group_id": ag_id,
                    "criterion_id": kw_id,
                    "keyword_text": text,
                    "match_type": match_type,
                    "report_date": day_str,
                    "impressions": k_imps,
                    "clicks": k_clicks,
                    "cost_amount": f"{k_spend:.2f}",
                    "conversions": f"{k_conv:.2f}",
                    "conversions_value_amount": f"{k_rev:.2f}",
                    "all_conversions": f"{k_conv:.2f}",
                    "all_conversions_value_amount": f"{k_rev:.2f}",
                    "view_through_conversions": 0,
                },
            )
        shop_pool = 92.0 * 0.16 * mult
        for sku, share, roas in SHOPPING_SKUS:
            s_spend = round(shop_pool * share, 2)
            s_clicks = max(1, round(s_spend / 0.85))
            s_rev = round(s_spend * roas * Dice(("shop", day, sku)).between("r", 0.85, 1.2), 2)
            s_conv = round(s_rev / 72.0, 2)
            yield (
                "stg_google_ads__shopping_product_daily",
                {
                    "customer_id": CUSTOMER_ID,
                    "campaign_id": "gc_04",
                    "product_item_id": sku,
                    "report_date": day_str,
                    "impressions": round(s_clicks / 0.019),
                    "clicks": s_clicks,
                    "cost_amount": f"{s_spend:.2f}",
                    "conversions": f"{s_conv:.2f}",
                    "conversions_value_amount": f"{s_rev:.2f}",
                    "all_conversions": f"{s_conv:.2f}",
                    "all_conversions_value_amount": f"{s_rev:.2f}",
                },
            )
        day += timedelta(days=1)
