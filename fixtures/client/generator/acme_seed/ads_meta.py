"""Meta Ads objects, daily insights, and placement/device/demographic breakdowns."""

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING

from acme_seed.dice import Dice
from acme_seed.plans import GROWTH_START, YEARLY_GROWTH, cyber_weekend, day_multiplier
from acme_seed.rows import StagedRow, timestamp

if TYPE_CHECKING:
    from collections.abc import Iterator

ACCOUNT_ID = "act_401001"
AD_ACCOUNT_ROW_ID = "401001"
NOVEMBER = 11
DECEMBER = 12
EARLY_DEC_LAST_DAY = 20


@dataclass(frozen=True)
class MetaCampaignSpec:
    """Definition of a synthetic Meta Ads campaign."""

    cid: str
    name: str
    objective: str
    daily_share: float
    cpm_base: float
    ctr_base: float
    roas_base: float
    q4_only: bool = False


CAMPAIGNS: tuple[MetaCampaignSpec, ...] = (
    MetaCampaignSpec("mc_01", "Advantage+ Shopping Core", "OUTCOME_SALES", 0.34, 15.5, 0.017, 3.35),
    MetaCampaignSpec("mc_02", "Prospecting Broad UGC", "OUTCOME_SALES", 0.24, 13.8, 0.015, 2.55),
    MetaCampaignSpec(
        "mc_03", "Prospecting Lookalike 2pct", "OUTCOME_SALES", 0.14, 16.2, 0.013, 2.30
    ),
    MetaCampaignSpec("mc_04", "Retargeting DPA 30d", "OUTCOME_SALES", 0.14, 21.0, 0.024, 4.90),
    MetaCampaignSpec(
        "mc_05", "Creator Whitelisting", "OUTCOME_ENGAGEMENT", 0.08, 12.2, 0.018, 2.15
    ),
    MetaCampaignSpec(
        "mc_06",
        "Holiday Gift Guide Push",
        "OUTCOME_SALES",
        0.18,
        20.5,
        0.021,
        3.95,
        q4_only=True,
    ),
)

PLACEMENTS: tuple[tuple[str, str, float, float, float], ...] = (
    ("instagram", "instagram_reels", 0.34, 0.85, 0.92),
    ("instagram", "instagram_stories", 0.24, 0.98, 0.96),
    ("instagram", "feed", 0.20, 1.15, 1.18),
    ("facebook", "feed", 0.14, 1.05, 1.04),
    ("facebook", "facebook_reels", 0.08, 0.82, 0.85),
)

DEVICES: tuple[tuple[str, float, float], ...] = (
    ("mobile_app", 0.72, 1.02),
    ("mobile_web", 0.16, 0.88),
    ("desktop", 0.12, 1.18),
)

AGE_GENDER: tuple[tuple[str, str, float], ...] = (
    ("25-34", "female", 0.31),
    ("35-44", "female", 0.24),
    ("25-34", "male", 0.17),
    ("35-44", "male", 0.13),
    ("18-24", "female", 0.09),
    ("45-54", "female", 0.06),
)


@dataclass(frozen=True)
class MetaAdNode:
    """Materialized Meta ad joining campaign, ad set, and creative."""

    ad_id: str
    ad_set_id: str
    creative_id: str
    ad_name: str
    ad_set_name: str
    campaign: MetaCampaignSpec
    share: float
    is_primary: bool


def _build_nodes() -> list[MetaAdNode]:
    nodes: list[MetaAdNode] = []
    set_counter = 1
    ad_counter = 1
    for spec in CAMPAIGNS:
        for set_idx, set_label in ((1, "Broad"), (2, "Interest Stack")):
            ad_set_id = f"mas_{set_counter:02d}"
            set_counter += 1
            for ad_idx, ad_label in ((1, "Video Hook"), (2, "Static Lifestyle")):
                ad_id = f"mad_{ad_counter:02d}"
                creative_id = f"mcr_{ad_counter:02d}"
                ad_counter += 1
                share = spec.daily_share * 0.25 * (1.1 if ad_idx == 1 else 0.9)
                nodes.append(
                    MetaAdNode(
                        ad_id=ad_id,
                        ad_set_id=ad_set_id,
                        creative_id=creative_id,
                        ad_name=f"{spec.name} - {set_label} - {ad_label}",
                        ad_set_name=f"{spec.name} | {set_label}",
                        campaign=spec,
                        share=share,
                        is_primary=(set_idx == 1 and ad_idx == 1),
                    )
                )
    return nodes


AD_NODES = _build_nodes()


def _q4_cpm_factor(day: date) -> float:
    if day.month == NOVEMBER:
        return 1.48 if cyber_weekend(day) else 1.35
    if day.month == DECEMBER and day.day <= EARLY_DEC_LAST_DAY:
        return 1.38
    if day.month in {1, 2}:
        return 0.90
    return 1.0


def _spend_multiplier(day: date) -> float:
    years = (day - GROWTH_START).days / 365.25
    # Dampen Gear Guide organic spike so Meta doesn't inflate with organic press.
    base = day_multiplier(day)
    if date(2026, 10, 14) <= day <= date(2026, 10, 16):
        base = 1.15
    return (YEARLY_GROWTH**years) * (1.0 + (base - 1.0) * 0.65)


def meta_object_rows(now: datetime) -> Iterator[StagedRow]:
    """Emit Meta ad account, campaigns, ad sets, creatives, and ads."""
    created_ts = timestamp(datetime(2024, 10, 20, tzinfo=UTC))
    updated_ts = timestamp(now)
    yield (
        "stg_meta_ads_objects__ad_accounts",
        {
            "ad_account_id": AD_ACCOUNT_ROW_ID,
            "account_id": ACCOUNT_ID,
            "ad_account_name": "Acme Goods Official",
            "currency_code": "USD",
            "time_zone": "America/New_York",
            "account_status_code": 1,
            "created_at": created_ts,
        },
    )
    seen_sets: set[str] = set()
    for spec in CAMPAIGNS:
        yield (
            "stg_meta_ads_objects__campaigns",
            {
                "campaign_id": spec.cid,
                "account_id": ACCOUNT_ID,
                "campaign_name": spec.name,
                "objective": spec.objective,
                "status": "ACTIVE",
                "effective_status": "ACTIVE",
                "buying_type": "AUCTION",
                "bid_strategy": "LOWEST_COST_WITHOUT_CAP",
                "created_at": created_ts,
                "updated_at": updated_ts,
            },
        )
    for node in AD_NODES:
        if node.ad_set_id not in seen_sets:
            seen_sets.add(node.ad_set_id)
            yield (
                "stg_meta_ads_objects__ad_sets",
                {
                    "ad_set_id": node.ad_set_id,
                    "account_id": ACCOUNT_ID,
                    "campaign_id": node.campaign.cid,
                    "ad_set_name": node.ad_set_name,
                    "status": "ACTIVE",
                    "effective_status": "ACTIVE",
                    "optimization_goal": "OFFSITE_CONVERSIONS",
                    "billing_event": "IMPRESSIONS",
                    "destination_type": "WEBSITE",
                    "created_at": created_ts,
                    "updated_at": updated_ts,
                },
            )
        yield (
            "stg_meta_ads_objects__ad_creatives",
            {
                "ad_creative_id": node.creative_id,
                "account_id": ACCOUNT_ID,
                "ad_creative_name": node.ad_name,
                "status": "ACTIVE",
                "object_type": "VIDEO" if "Video" in node.ad_name else "PHOTO",
                "title": "Acme Goods — Built to Last",
                "call_to_action_type": "SHOP_NOW",
                "link_url": "https://acme.example.com/collections/all",
            },
        )
        yield (
            "stg_meta_ads_objects__ads",
            {
                "ad_id": node.ad_id,
                "account_id": ACCOUNT_ID,
                "campaign_id": node.campaign.cid,
                "ad_set_id": node.ad_set_id,
                "ad_creative_id": node.creative_id,
                "ad_name": node.ad_name,
                "status": "ACTIVE",
                "effective_status": "ACTIVE",
                "created_at": created_ts,
                "updated_at": updated_ts,
            },
        )


def _action_rows(
    ad_id: str, day_str: str, clicks: int, purchases: int, value: float
) -> Iterator[StagedRow]:
    link_clicks = max(1, round(clicks * 0.78))
    carts = max(purchases, round(link_clicks * 0.14))
    checkouts = max(purchases, round(carts * 0.45))
    for action_type, qty in (
        ("link_click", link_clicks),
        ("add_to_cart", carts),
        ("initiate_checkout", checkouts),
        ("purchase", purchases),
    ):
        yield (
            "stg_meta_ads_insights__ad_insight_actions",
            {
                "ad_id": ad_id,
                "report_date": day_str,
                "action_type": action_type,
                "action_value": str(qty),
                "click_1d_value": str(round(qty * 0.65)),
                "click_7d_value": str(round(qty * 0.88)),
                "view_1d_value": str(max(0, qty - round(qty * 0.88))),
            },
        )
        if qty > 0 and action_type == "purchase":
            yield (
                "stg_meta_ads_insights__ad_insight_action_values",
                {
                    "ad_id": ad_id,
                    "report_date": day_str,
                    "action_type": "purchase",
                    "action_value": f"{value:.2f}",
                    "click_1d_value": f"{value * 0.65:.2f}",
                    "click_7d_value": f"{value * 0.88:.2f}",
                    "view_1d_value": f"{value * 0.12:.2f}",
                },
            )
            yield (
                "stg_meta_ads_insights__ad_insight_costs_per_action",
                {
                    "ad_id": ad_id,
                    "report_date": day_str,
                    "action_type": "purchase",
                    "action_value": "0.00",
                },
            )


def _breakdown_rows(
    node: MetaAdNode, day_str: str, totals: tuple[float, int, int, int, float]
) -> Iterator[StagedRow]:
    spend, imps, clicks, purchases, rev = totals
    video = "Video" in node.ad_name
    for platform, position, share, cpm_m, roas_m in PLACEMENTS:
        p_spend = round(spend * share, 2)
        p_imps = max(1, round(imps * share / cpm_m))
        p_clicks = max(0, round(clicks * share * (1.1 if position == "feed" else 0.95)))
        p_plays = round(p_imps * (0.34 if video else 0.05))
        p_rev = round(rev * share * roas_m, 2)
        p_purch = round(purchases * share * roas_m)
        yield (
            "stg_meta_ads_breakdowns__ad_insights_by_placement",
            {
                "ad_id": node.ad_id,
                "report_date": day_str,
                "publisher_platform": platform,
                "platform_position": position,
                "account_id": ACCOUNT_ID,
                "campaign_id": node.campaign.cid,
                "ad_set_id": node.ad_set_id,
                "account_currency": "USD",
                "spend_amount": f"{p_spend:.2f}",
                "impressions": p_imps,
                "clicks": p_clicks,
                "inline_link_clicks": round(p_clicks * 0.78),
                "video_plays": p_plays,
                "video_thruplays": round(p_plays * 0.28),
            },
        )
        yield (
            "stg_meta_ads_breakdowns__ad_insight_actions_by_placement",
            {
                "ad_id": node.ad_id,
                "report_date": day_str,
                "publisher_platform": platform,
                "platform_position": position,
                "action_type": "purchase",
                "action_quantity": str(p_purch),
                "action_value_amount": f"{p_rev:.2f}",
            },
        )
    for device, share, eff in DEVICES:
        yield (
            "stg_meta_ads_breakdowns__ad_insights_by_device",
            {
                "ad_id": node.ad_id,
                "report_date": day_str,
                "device_platform": device,
                "account_id": ACCOUNT_ID,
                "campaign_id": node.campaign.cid,
                "ad_set_id": node.ad_set_id,
                "account_currency": "USD",
                "spend_amount": f"{spend * share:.2f}",
                "impressions": max(1, round(imps * share)),
                "clicks": max(0, round(clicks * share * eff)),
            },
        )
    for age, gender, share in AGE_GENDER:
        yield (
            "stg_meta_ads_breakdowns__ad_insights_by_age_gender",
            {
                "ad_id": node.ad_id,
                "report_date": day_str,
                "age": age,
                "gender": gender,
                "account_id": ACCOUNT_ID,
                "campaign_id": node.campaign.cid,
                "ad_set_id": node.ad_set_id,
                "account_currency": "USD",
                "spend_amount": f"{spend * share:.2f}",
                "impressions": max(1, round(imps * share)),
                "clicks": max(0, round(clicks * share)),
            },
        )


def meta_daily_rows(first_day: date, last_day: date) -> Iterator[StagedRow]:
    """Emit daily Meta Ads insights and breakdowns across ``first_day..last_day``."""
    day = first_day
    while day <= last_day:
        day_str = day.isoformat()
        spend_mult = _spend_multiplier(day)
        cpm_mult = _q4_cpm_factor(day)
        is_q4 = day.month in {11, 12}
        for node in AD_NODES:
            if node.campaign.q4_only and not is_q4:
                continue
            dice = Dice(("meta", day, node.ad_id))
            spend = round(135.0 * node.share * spend_mult * dice.between("s", 0.85, 1.18), 2)
            cpm = node.campaign.cpm_base * cpm_mult * dice.between("cpm", 0.92, 1.10)
            imps = max(100, round(spend / cpm * 1000))
            freq = round(dice.between("freq", 1.15, 1.55), 2)
            reach = max(1, round(imps / freq))
            ctr = node.campaign.ctr_base * dice.between("ctr", 0.88, 1.15)
            clicks = max(1, round(imps * ctr))
            roas = node.campaign.roas_base * (1.25 if cyber_weekend(day) else 1.0)
            roas *= dice.between("roas", 0.84, 1.18)
            rev = round(spend * roas, 2)
            purchases = max(0, round(rev / 86.0))
            plays = round(imps * 0.26) if "Video" in node.ad_name else 0
            yield (
                "stg_meta_ads_insights__ad_insights",
                {
                    "ad_id": node.ad_id,
                    "report_date": day_str,
                    "account_id": ACCOUNT_ID,
                    "campaign_id": node.campaign.cid,
                    "ad_set_id": node.ad_set_id,
                    "account_currency": "USD",
                    "spend_amount": f"{spend:.2f}",
                    "impressions": imps,
                    "reach": reach,
                    "frequency": f"{freq:.2f}",
                    "clicks": clicks,
                    "unique_clicks": max(1, round(clicks * 0.86)),
                    "inline_link_clicks": max(1, round(clicks * 0.78)),
                    "ctr": f"{clicks / imps * 100:.4f}",
                    "cpc_amount": f"{spend / clicks:.4f}",
                    "cpm_amount": f"{spend / imps * 1000:.4f}",
                    "cpp_amount": f"{spend / max(1, reach) * 1000:.4f}",
                    "video_plays": plays,
                    "video_thruplays": round(plays * 0.25),
                    "video_p25_watched": round(plays * 0.48),
                    "video_p50_watched": round(plays * 0.30),
                    "video_p75_watched": round(plays * 0.18),
                    "video_p100_watched": round(plays * 0.09),
                },
            )
            yield from _action_rows(node.ad_id, day_str, clicks, purchases, rev)
            if node.is_primary:
                yield from _breakdown_rows(node, day_str, (spend, imps, clicks, purchases, rev))
        day += timedelta(days=1)
