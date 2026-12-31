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
