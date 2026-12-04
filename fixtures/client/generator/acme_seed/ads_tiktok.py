"""TikTok Ads campaigns, ad groups, ads, and daily performance reports."""

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING

from acme_seed.dice import Dice
from acme_seed.plans import GROWTH_START, YEARLY_GROWTH, cyber_weekend, day_multiplier
from acme_seed.rows import StagedRow, timestamp

if TYPE_CHECKING:
    from collections.abc import Iterator

ADVERTISER_ID = "701001001"


@dataclass(frozen=True)
class TikTokCampaignSpec:
    """Definition of a synthetic TikTok campaign."""

    cid: str
    name: str
    objective: str
    share: float
    cpm_base: float
    ctr_base: float
    cvr_base: float


TIKTOK_CAMPAIGNS: tuple[TikTokCampaignSpec, ...] = (
    TikTokCampaignSpec("tc_01", "UGC Prospecting Scale", "PRODUCT_SALES", 0.48, 7.8, 0.013, 0.019),
    TikTokCampaignSpec(
        "tc_02", "Spark Ads Creator Reviews", "WEB_CONVERSIONS", 0.34, 8.6, 0.016, 0.022
    ),
    TikTokCampaignSpec(
        "tc_03", "Catalog Retargeting VSA", "CATALOG_SALES", 0.18, 10.5, 0.021, 0.036
    ),
)


def tiktok_object_rows(now: datetime) -> Iterator[StagedRow]:
    """Emit TikTok campaigns, ad groups, and ads."""
    created_ts = timestamp(datetime(2024, 10, 20, tzinfo=UTC))
    updated_ts = timestamp(now)
    for idx, spec in enumerate(TIKTOK_CAMPAIGNS, start=1):
        yield (
            "stg_tiktok_ads__campaigns",
            {
                "campaign_id": spec.cid,
                "advertiser_id": ADVERTISER_ID,
                "campaign_name": spec.name,
                "objective_type": spec.objective,
                "budget_mode": "BUDGET_MODE_DAY",
                "budget_amount": f"{spec.share * 120:.2f}",
                "operation_status": "ENABLE",
                "secondary_status": "CAMPAIGN_STATUS_ENABLE",
                "created_at": created_ts,
                "updated_at": updated_ts,
            },
        )
        for ag_idx in (1, 2):
            ag_id = f"tag_{idx:02d}_{ag_idx}"
            yield (
                "stg_tiktok_ads__ad_groups",
                {
                    "ad_group_id": ag_id,
                    "campaign_id": spec.cid,
                    "advertiser_id": ADVERTISER_ID,
                    "ad_group_name": f"{spec.name} | Audience {ag_idx}",
                    "placement_type": "PLACEMENT_TYPE_NORMAL",
                    "optimization_goal": "CONVERT",
                    "billing_event": "OCPM",
                    "bid_type": "BID_TYPE_NO_BID",
                    "budget_mode": "BUDGET_MODE_DAY",
                    "budget_amount": f"{spec.share * 60:.2f}",
                    "operation_status": "ENABLE",
                    "created_at": created_ts,
                    "updated_at": updated_ts,
                },
            )
            yield (
                "stg_tiktok_ads__ads",
                {
                    "ad_id": f"tad_{idx:02d}_{ag_idx}",
                    "ad_group_id": ag_id,
                    "campaign_id": spec.cid,
                    "advertiser_id": ADVERTISER_ID,
                    "ad_name": f"{spec.name} Clip {ag_idx}",
                    "ad_format": "SINGLE_VIDEO",
                    "ad_text": "Shop Acme Goods seasonal essentials",
                    "call_to_action": "SHOP_NOW",
                    "landing_page_url": "https://acme.example.com/collections/new-arrivals",
                    "operation_status": "ENABLE",
                    "created_at": created_ts,
                    "updated_at": updated_ts,
                },
            )


def tiktok_daily_rows(first_day: date, last_day: date) -> Iterator[StagedRow]:
    """Emit daily TikTok ad performance rows across ``first_day..last_day``."""
    day = first_day
    while day <= last_day:
        years = (day - GROWTH_START).days / 365.25
        base = 1.12 if date(2026, 10, 14) <= day <= date(2026, 10, 16) else day_multiplier(day)
        # TikTok budget ramps faster YoY than baseline channels.
        spend_mult = ((YEARLY_GROWTH * 1.08) ** years) * (1.0 + (base - 1.0) * 0.55)
        q4_cpm = 1.32 if day.month in {11, 12} else 1.0
        day_str = day.isoformat()
        for idx, spec in enumerate(TIKTOK_CAMPAIGNS, start=1):
            for ag_idx, split in ((1, 0.56), (2, 0.44)):
                ad_id = f"tad_{idx:02d}_{ag_idx}"
                dice = Dice(("tiktok", day, ad_id))
                base_budget = 38.0 * spec.share * split * spend_mult
                spend = round(base_budget * dice.between("s", 0.82, 1.2), 2)
                cpm = spec.cpm_base * q4_cpm * dice.between("cpm", 0.9, 1.15)
                imps = max(120, round(spend / cpm * 1000))
                clicks = max(1, round(imps * spec.ctr_base * dice.between("ctr", 0.85, 1.2)))
                conv_mult = 1.35 if cyber_weekend(day) else 1.0
                cvr_noise = dice.between("c", 0.75, 1.3)
                convs = max(0, round(clicks * spec.cvr_base * conv_mult * cvr_noise))
                plays = round(imps * 0.72)
                yield (
                    "stg_tiktok_ads__ad_daily_report",
                    {
                        "advertiser_id": ADVERTISER_ID,
                        "ad_id": ad_id,
                        "report_date": day_str,
                        "spend_amount": f"{spend:.2f}",
                        "impressions": imps,
                        "clicks": clicks,
                        "reach": max(1, round(imps * 0.82)),
                        "conversions": convs,
                        "complete_payments": convs,
                        "video_plays": plays,
                        "video_views_p100": round(plays * 0.11),
                        "ad_likes": round(imps * 0.008),
                        "ad_comments": round(imps * 0.0007),
                        "ad_shares": round(imps * 0.0012),
                    },
                )
        day += timedelta(days=1)
