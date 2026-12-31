"""End-to-end tests for the 30-day Arc 1 v0 pilot, DM guardrails, and Flight Recorder."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError

from dipper_sim.director import DmKnobPatch, apply_knob_patch
from dipper_sim.episodes import ARC1_PILOT_EPISODES
from dipper_sim.lake import open_lake
from dipper_sim.personas import DEFAULT_PERSONAS
from dipper_sim.runner import init_run, lake_path, world_path
from dipper_sim.season import run_season
from dipper_sim.world import default_world, load_world


def test_personas_have_distinct_accounts_and_access_boundaries() -> None:
    emails = {p.email for p in DEFAULT_PERSONAS.values()}
    assert len(emails) == 4
    assert "finance" not in DEFAULT_PERSONAS["ops"].groups
    assert "finance" in DEFAULT_PERSONAS["finance"].groups
    prompt = DEFAULT_PERSONAS["finance"].system_prompt("Audit margins", "2026-04-09")
    assert "Never be a polite cheerleader" in prompt
    assert "maya@acme.com" in prompt


def test_dm_knob_patch_rejects_out_of_bounds_and_extra_fields() -> None:
    state = default_world(date(2026, 4, 1), history_days=30, seed=1)

    with pytest.raises(ValidationError):
        DmKnobPatch(rationale="too high", global_demand_multiplier=8.0)

    with pytest.raises(ValidationError):
        DmKnobPatch.model_validate({"rationale": "hack", "raw_csv_rows": ["bad"]})

    bad_sku_patch = DmKnobPatch(
        rationale="unknown sku",
        sku_demand_multipliers={"DOES-NOT-EXIST": 1.5},
    )
    with pytest.raises(ValidationError):
        apply_knob_patch(state, bad_sku_patch)


def test_thirty_day_arc1_pilot_end_to_end(tmp_path: Path) -> None:
    run_dir = tmp_path / "pilot"
    init_run(run_dir, start_date=date(2026, 4, 1), history_days=30, seed=42)

    summary = run_season(run_dir, days=30, episodes=ARC1_PILOT_EPISODES)

    assert summary.days_run == 30
    assert summary.episode_days == 8
    assert summary.quiet_days == 22
    assert summary.checkpoints_created == ("pre-day-001", "pre-day-014", "pre-day-028")
    assert summary.total_mock_api_calls >= 6
    assert summary.total_errors == 0

    # Verify both Campaign #1 and Campaign #2 landed in world.json and DuckLake
    state = load_world(world_path(run_dir))
    assert state.day_index == 30
    assert {c.campaign_id for c in state.email_campaigns} >= {"CMP-001", "CMP-002"}
    assert len(state.open_pos) >= 1
    assert state.knobs.supplier_delay_days_by_sku.get("ACME-102") == 5

    with open_lake(lake_path(run_dir), read_only=True) as conn:
        rows = conn.execute(
            "select campaign_id, sum(sends), sum(attributed_orders) "
            "from acme_staging.stg_klaviyo__campaign_daily "
            "group by campaign_id order by campaign_id"
        ).fetchall()
    by_cmp = {row[0]: (int(row[1]), int(row[2])) for row in rows}
    assert by_cmp["CMP-001"][0] == 1200 and by_cmp["CMP-001"][1] > 0
    assert by_cmp["CMP-002"][0] == 1600 and by_cmp["CMP-002"][1] > 0

    # Verify complete Flight Recorder structure on both episode and quiet days
    day1 = run_dir / "days" / "day-001"
    for expected in (
        "day_summary.json",
        "world_knobs.json",
        "mock_api_calls.jsonl",
        "routines_and_alerts.jsonl",
        "git_diff.patch",
    ):
        assert (day1 / expected).exists()
    assert (day1 / "renders").is_dir()
    assert (day1 / "conversations" / "01-growth.json").exists()

    knobs_day1 = json.loads((day1 / "world_knobs.json").read_text(encoding="utf8"))
    assert knobs_day1["dm_patch"] is not None
    assert "CMP-001" in knobs_day1["dm_patch"]["rationale"]

    day2 = run_dir / "days" / "day-002"
    summary_day2 = json.loads((day2 / "day_summary.json").read_text(encoding="utf8"))
    assert summary_day2["episode"] is None
    assert summary_day2["conversations"] == 0
