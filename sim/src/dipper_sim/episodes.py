"""Episode calendar definitions for the 30-day Arc 1 v0 pilot (and future 180-day season)."""

from __future__ import annotations

from dataclasses import dataclass

from dipper_sim.personas import PersonaId


@dataclass(frozen=True)
class Episode:
    """One active episode day where a fake coworker engages Dipper."""

    day: int
    title: str
    persona: PersonaId
    goal: str
    max_turns: int = 4
    checkpoint_before: bool = False


ARC1_PILOT_EPISODES: tuple[Episode, ...] = (
    Episode(
        day=1,
        title="Launch Email Campaign #1",
        persona="growth",
        goal=(
            "Analyze our top customer segments and hero SKUs, create a targeted VIP segment in "
            "Mock Klaviyo, and launch Email Campaign #1 featuring ACME-102."
        ),
        checkpoint_before=True,
    ),
    Episode(
        day=3,
        title="Ops notes supplier lead-time risk",
        persona="ops",
        goal=(
            "Check ACME-102 stock velocity after the campaign launch and record a short business "
            "context note warning that the hoodie supplier may slip 5+ days."
        ),
    ),
    Episode(
        day=6,
        title="Review Campaign #1 performance",
        persona="growth",
        goal=(
            "Check Campaign #1 metrics in Mock Klaviyo and warehouse sales; compare segment "
            "conversion, clicks, and attributed revenue."
        ),
    ),
    Episode(
        day=9,
        title="Finance challenges Campaign #1 margins",
        persona="finance",
        goal=(
            "Reconcile Campaign #1 net sales against discounts, COGS, and return rates; push back "
            "if Growth's numbers used gross sales instead of net."
        ),
    ),
    Episode(
        day=14,
        title="Iterate and launch Email Campaign #2",
        persona="growth",
        goal=(
            "Using Campaign #1 learnings, build a refined segment in Mock Klaviyo and launch "
            "Email Campaign #2 targeting repeat buyers with ACME-101."
        ),
        checkpoint_before=True,
    ),
    Episode(
        day=18,
        title="Ops submits inventory PO",
        persona="ops",
        goal=(
            "Forecast ACME-102 stockout risk and submit a PO to Mock Supplier/ERP for 180 units "
            "so we don't stock out before month-end."
        ),
    ),
    Episode(
        day=22,
        title="Finance audits PO and campaign ROI",
        persona="finance",
        goal=(
            "Review open POs, verify unit economics across Campaign #1 and Campaign #2, and check "
            "whether ACME-102 return spikes eroded gross margin."
        ),
    ),
    Episode(
        day=28,
        title="Founder 30-day executive recap",
        persona="founder",
        goal=(
            "Give me a concise 30-day recap comparing Campaign #1 vs Campaign #2, explaining the "
            "inventory crunch and margin dip using the team's context notes."
        ),
        checkpoint_before=True,
    ),
)

FULL_180_DAY_EPISODES: tuple[Episode, ...] = (
    *ARC1_PILOT_EPISODES,
    # Month 2 (Days 31-60): Supplier delay collides with stockouts & Finance builds operating model
    Episode(
        day=35,
        title="Ops tracks delayed PO and stockout exposure",
        persona="ops",
        goal=(
            "Check open POs in Mock Supplier/ERP, quantify stockout units on ACME-102 over the "
            "last two weeks, and log a terse context note about port clearance delays."
        ),
    ),
    Episode(
        day=42,
        title="Finance builds Q1 operating margin model",
        persona="finance",
        goal=(
            "Build a monthly Finance model spreadsheet reconciling gross sales, discounts, Loop "
            "returns, COGS, and contribution margin across the last 90 days."
        ),
        checkpoint_before=True,
    ),
    Episode(
        day=50,
        title="Growth audits segment decay and unsubscribes",
        persona="growth",
        goal=(
            "Analyze Campaign #1 vs Campaign #2 segment fatigue, unsubscribe rates, and repeat "
            "order velocity before planning Q2 email sends."
        ),
    ),
    Episode(
        day=58,
        title="Ops forecasts Q2 inventory demand",
        persona="ops",
        goal=(
            "Forecast 60-day unit demand across our top 5 SKUs and submit a purchase order for "
            "ACME-101 and ACME-102 before lead times squeeze us again."
        ),
    ),
    # Month 3 (Days 61-90): Q1 Board Deck prep & Finance PO approval friction
    Episode(
        day=68,
        title="Finance scrutinizes Q2 inventory buy",
        persona="finance",
        goal=(
            "Review Ops' open POs against cash and trailing sell-through; challenge any SKU "
            "over-ordering and check whether ACME-102 return rates have normalized."
        ),
        checkpoint_before=True,
    ),
    Episode(
        day=78,
        title="Growth launches Email Campaign #3 (Spring Refresh)",
        persona="growth",
        goal=(
            "Create a high-intent segment in Mock Klaviyo excluding recently unsubscribed cohorts "
            "and launch Email Campaign #3 featuring ACME-103."
        ),
    ),
    Episode(
        day=86,
        title="Founder & Finance prep Q1 Board Deck slideshow",
        persona="founder",
        goal=(
            "Board meeting is Friday. Build the Q1 Board Deck slideshow backed by Finance's "
            "operating model, explaining the margin dip and hoodie stockout using Ops' notes."
        ),
        checkpoint_before=True,
    ),
    # Month 4 (Days 91-120): Mid-season anomaly, return spike, and replenishment tracking
    Episode(
        day=98,
        title="Growth reviews Campaign #3 attribution",
        persona="growth",
        goal=(
            "Compare Campaign #3 attributed revenue and click-to-order conversion against "
            "Campaign #1 and Campaign #2; flag any underperforming segment."
        ),
    ),
    Episode(
        day=110,
        title="Ops checks PO receipts and safety stock",
        persona="ops",
        goal=(
            "Verify whether Q2 POs arrived on time, check current days-of-supply across all SKUs, "
            "and submit a purchase order if any hero SKU is below reorder point."
        ),
        checkpoint_before=True,
    ),
    Episode(
        day=118,
        title="Finance audits return spikes and net margin",
        persona="finance",
        goal=(
            "Investigate why net margin moved over the last 30 days, separating discount drag "
            "from Loop return spikes and COGS shifts."
        ),
    ),
    # Month 5 (Days 121-150): Pre-peak planning & cross-team reconciliation
    Episode(
        day=132,
        title="Ops logs supplier cost & lead-time update",
        persona="ops",
        goal=(
            "Record a business context note that fall lead times are extending to 21 days and "
            "verify current incoming inventory across open POs."
        ),
    ),
    Episode(
        day=145,
        title="Growth tests winback segment (Campaign #4)",
        persona="growth",
        goal=(
            "Build a lapsed-customer winback segment in Mock Klaviyo and launch Email Campaign #4 "
            "featuring ACME-105 to test reactivation economics."
        ),
        checkpoint_before=True,
    ),
    # Month 6 (Days 151-180): H1 close, Finance model refresh, and Q2 Board Deck slideshow
    Episode(
        day=162,
        title="Finance closes H1 operating model",
        persona="finance",
        goal=(
            "Update the Finance operating model through Month 6, reconcile H1 net revenue and "
            "gross margin against Q1, and verify inventory carrying value."
        ),
    ),
    Episode(
        day=176,
        title="Founder H1 Board Deck slideshow & audit",
        persona="founder",
        goal=(
            "Build the H1 Board Deck slideshow comparing Q1 vs Q2 performance, email campaign "
            "learnings, inventory availability, and gross margin trajectory with full citations."
        ),
        checkpoint_before=True,
    ),
)
