"""Outer-Loop World Director (DM): inspects day write-outs and emits bounded knob patches."""

from __future__ import annotations

import json
import urllib.request
from typing import Any, Protocol

from pydantic import BaseModel, ConfigDict, Field

from dipper_sim.world import WorldKnobs, WorldState


class CampaignAdjustment(BaseModel):
    """Bounded adjustment to an active email campaign's performance parameters."""

    model_config = ConfigDict(extra="forbid")

    campaign_id: str = Field(min_length=1, max_length=64)
    conversion_multiplier: float | None = Field(default=None, ge=0.25, le=4.0)
    unsubscribe_rate: float | None = Field(default=None, ge=0.0, le=0.15)


class DmKnobPatch(BaseModel):
    """Schema-validated, bounded knob update emitted by the Outer-Loop DM."""

    model_config = ConfigDict(extra="forbid")

    rationale: str = Field(min_length=1, max_length=1000)
    global_demand_multiplier: float | None = Field(default=None, ge=0.4, le=3.0)
    sku_demand_multipliers: dict[str, float] = Field(default_factory=dict)
    global_return_rate: float | None = Field(default=None, ge=0.01, le=0.5)
    sku_return_rate_overrides: dict[str, float] = Field(default_factory=dict)
    cogs_multiplier: float | None = Field(default=None, ge=0.6, le=2.0)
    discount_rate: float | None = Field(default=None, ge=0.0, le=0.5)
    supplier_delay_days_by_sku: dict[str, int] = Field(default_factory=dict)
    campaign_adjustments: list[CampaignAdjustment] = Field(default_factory=list)


def apply_knob_patch(state: WorldState, patch: DmKnobPatch) -> WorldState:
    """Validate and apply a `DmKnobPatch` to `state` in place, enforcing all `WorldKnobs` bounds."""
    merged = state.knobs.model_dump()
    if patch.global_demand_multiplier is not None:
        merged["global_demand_multiplier"] = patch.global_demand_multiplier
    if patch.global_return_rate is not None:
        merged["global_return_rate"] = patch.global_return_rate
    if patch.cogs_multiplier is not None:
        merged["cogs_multiplier"] = patch.cogs_multiplier
    if patch.discount_rate is not None:
        merged["discount_rate"] = patch.discount_rate
    merged["sku_demand_multipliers"] = {
        **merged["sku_demand_multipliers"],
        **patch.sku_demand_multipliers,
    }
    merged["sku_return_rate_overrides"] = {
        **merged["sku_return_rate_overrides"],
        **patch.sku_return_rate_overrides,
    }
    merged["supplier_delay_days_by_sku"] = {
        **merged["supplier_delay_days_by_sku"],
        **patch.supplier_delay_days_by_sku,
    }
    # Re-validate through WorldKnobs so SKU names and numeric bounds are strictly enforced
    state.knobs = WorldKnobs.model_validate(merged)

    by_id = {c.campaign_id: c for c in state.email_campaigns}
    for adj in patch.campaign_adjustments:
        campaign = by_id.get(adj.campaign_id)
        if campaign is None:
            continue
        if adj.conversion_multiplier is not None:
            campaign.conversion_multiplier = adj.conversion_multiplier
        if adj.unsubscribe_rate is not None:
            campaign.unsubscribe_rate = adj.unsubscribe_rate

    return state


class Director(Protocol):
    """Decides bounded world-knob updates after an episode day."""

    def decide(
        self,
        state: WorldState,
        *,
        episode_title: str,
        day_api_calls: list[dict[str, Any]],
    ) -> DmKnobPatch | None: ...


class RuleBasedDirector:
    """Deterministic closed-loop DM that reacts realistically to Dipper's write-outs."""

    def decide(
        self,
        state: WorldState,
        *,
        episode_title: str,
        day_api_calls: list[dict[str, Any]],
    ) -> DmKnobPatch | None:
        sku_demand: dict[str, float] = {}
        sku_delays: dict[str, int] = {}
        sku_returns: dict[str, float] = {}
        campaign_adjs: list[CampaignAdjustment] = []
        notes: list[str] = []

        for call in day_api_calls:
            if not call.get("mutated_world"):
                continue
            op = call.get("operation")
            resp = call.get("response") or {}
            if op == "send_campaign":
                cmp = resp.get("campaign") or {}
                cid = cmp.get("campaign_id")
                sku = cmp.get("featured_sku")
                if cid == "CMP-001":
                    campaign_adjs.append(
                        CampaignAdjustment(
                            campaign_id=cid,
                            conversion_multiplier=2.2,
                            unsubscribe_rate=0.004,
                        )
                    )
                    if sku:
                        sku_demand[sku] = 2.0
                    notes.append(
                        f"{cid} resonated strongly with VIPs, spiking {sku or 'hero'} demand"
                    )
                elif cid:
                    campaign_adjs.append(
                        CampaignAdjustment(
                            campaign_id=cid,
                            conversion_multiplier=1.45,
                            unsubscribe_rate=0.012,
                        )
                    )
                    notes.append(f"{cid} showed mixed segment response with elevated unsubscribes")
            elif op == "create_purchase_order":
                po = resp.get("purchase_order") or {}
                sku = po.get("sku")
                if sku:
                    sku_delays[sku] = 5
                    notes.append(f"Injected 5-day port delay on supplier shipments for {sku}")

        if not notes and state.day_index == 9:
            sku_returns["ACME-102"] = 0.24
            notes.append(
                "Elevated fit-related return rate on ACME-102 following rapid sell-through"
            )

        if not notes:
            return None

        return DmKnobPatch(
            rationale=f"[{episode_title}] " + "; ".join(notes),
            sku_demand_multipliers=sku_demand,
            sku_return_rate_overrides=sku_returns,
            supplier_delay_days_by_sku=sku_delays,
            campaign_adjustments=campaign_adjs,
        )


class OpenAiCompatibleDirector:
    """LLM-powered Outer-Loop DM returning schema-validated `DmKnobPatch` JSON."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str = "gpt-6.2-sol",
        reasoning_effort: str | None = "medium",
        timeout_s: int = 60,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.reasoning_effort = reasoning_effort
        self.timeout_s = timeout_s

    def decide(
        self,
        state: WorldState,
        *,
        episode_title: str,
        day_api_calls: list[dict[str, Any]],
    ) -> DmKnobPatch | None:
        prompt = (
            "You are the Outer-Loop World Director for a simulated e-commerce company. "
            "Inspect today's write-outs and return ONLY a valid JSON object matching DmKnobPatch "
            "(or `{}` if no change is needed). Never invent raw CSV rows; "
            "only adjust bounded knobs.\n\n"
            f"Day {state.day_index} ({state.sim_date.isoformat()}): {episode_title}\n"
            f"Current knobs: {state.knobs.model_dump_json()}\n"
            f"Today's mock API calls: {json.dumps(day_api_calls)}\n"
            f"DmKnobPatch JSON schema: {json.dumps(DmKnobPatch.model_json_schema())}"
        )
        req_body: dict[str, Any] = {
            "model": self.model,
            "messages": [{"role": "user", "content": prompt}],
            "response_format": {"type": "json_object"},
        }
        if self.reasoning_effort:
            req_body["reasoning_effort"] = self.reasoning_effort
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(req_body).encode("utf8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
            body: dict[str, Any] = json.loads(resp.read().decode("utf8"))
        content = str(body["choices"][0]["message"]["content"]).strip()
        parsed = json.loads(content)
        if not parsed:
            return None
        return DmKnobPatch.model_validate(parsed)
