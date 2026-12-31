"""Tests for the full 180-day 3-arc season, product-gap audit analyzer, and demo export."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

from dipper_sim.audit import audit_run, format_audit_markdown
from dipper_sim.episodes import FULL_180_DAY_EPISODES
from dipper_sim.export_demo import export_demo_workspace
from dipper_sim.runner import init_run, world_path
from dipper_sim.season import run_season
from dipper_sim.world import load_world


def test_full_180_day_three_arc_season_audit_and_demo_export(tmp_path: Path) -> None:
    run_dir = tmp_path / "season-180"
    init_run(run_dir, start_date=date(2026, 1, 1), history_days=30, seed=42)

    summary = run_season(run_dir, days=180, episodes=FULL_180_DAY_EPISODES)

    assert summary.days_run == 180
    assert summary.episode_days == len(FULL_180_DAY_EPISODES)
    assert summary.quiet_days == 180 - len(FULL_180_DAY_EPISODES)
    assert len(summary.checkpoints_created) >= 6
    assert summary.total_errors == 0

    state = load_world(world_path(run_dir))
    assert state.day_index == 180
    assert {c.campaign_id for c in state.email_campaigns} >= {
        "CMP-001",
        "CMP-002",
        "CMP-003",
        "CMP-004",
    }
    assert len(state.open_pos) >= 2

    # Audit the 180-day Flight Recorder traces
    report = audit_run(run_dir)
    assert report.total_days == 180
    assert report.episode_days == len(FULL_180_DAY_EPISODES)
    assert report.total_orders > 1_500
    assert report.total_stockout_units > 0
    assert report.total_write_outs >= 8
    assert report.total_command_errors == 0

    md = format_audit_markdown(report)
    assert "# Dipper Simulation Product-Gap Audit" in md
    assert "180" in md

    # Export clean passing run for demo.askdipper.com
    export_dir = tmp_path / "demo-export"
    exported = export_demo_workspace(run_dir, export_dir)
    assert (exported / "world.json").exists()
    assert (exported / "clock.txt").exists()
    assert (exported / "lake" / "catalog.duckdb").exists()
    assert (exported / "audit_report.md").exists()
    manifest = json.loads((exported / "demo_manifest.json").read_text(encoding="utf8"))
    assert manifest["days_simulated"] == 180
    assert manifest["total_command_errors"] == 0


def test_audit_detects_command_errors_api_errors_and_blocks_dirty_export(tmp_path: Path) -> None:
    run_dir = tmp_path / "dirty-run"
    init_run(run_dir, start_date=date(2026, 1, 1), history_days=30, seed=5)
    run_season(run_dir, days=3, episodes=FULL_180_DAY_EPISODES[:1])

    # Inject a command error & 3-turn friction into day-001 conversation + a 404 mock API error
    conv_file = run_dir / "days" / "day-001" / "conversations" / "01-growth.json"
    conv = json.loads(conv_file.read_text(encoding="utf8"))
    conv["turns"].append(
        {
            "as_email": "ana@acme.com",
            "conversation_id": "sim-conv-001",
            "user_message": "Retry write-out",
            "assistant_reply": "",
            "tool_calls": [],
            "errors": ["CommandError: write-out limit exceeded"],
            "duration_ms": 10,
        }
    )
    conv_file.write_text(json.dumps(conv, indent=2), encoding="utf8")

    api_file = run_dir / "days" / "day-001" / "mock_api_calls.jsonl"
    with api_file.open("a", encoding="utf8") as handle:
        handle.write(
            json.dumps(
                {
                    "service": "erp",
                    "transport": "mcp",
                    "operation": "create_purchase_order",
                    "status": 404,
                    "response": {"error": "Unknown SKU: BAD-SKU"},
                    "mutated_world": False,
                }
            )
            + "\n"
        )

    report = audit_run(run_dir)
    categories = {f.category for f in report.findings}
    assert "command_error" in categories
    assert "mock_api_error" in categories
    assert "multi_turn_friction" in categories
    assert report.total_command_errors == 1

    with pytest.raises(ValueError, match="Refusing to export"):
        export_demo_workspace(run_dir, tmp_path / "blocked-export")
