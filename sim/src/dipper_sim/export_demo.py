"""Export a clean passing simulation workspace to seed a living demo (e.g. demo.askdipper.com)."""

from __future__ import annotations

import json
import shutil
from datetime import UTC, datetime
from pathlib import Path

from dipper_sim.audit import audit_run, format_audit_markdown
from dipper_sim.runner import clock_path, lake_path, repo_path, world_path
from dipper_sim.world import load_world


def export_demo_workspace(
    run_dir: Path,
    out_dir: Path,
    *,
    allow_errors: bool = False,
) -> Path:
    """Package a completed simulation run's lake, repo, clock, and audit report for demo export."""
    report = audit_run(run_dir)
    if report.total_command_errors > 0 and not allow_errors:
        raise ValueError(
            f"Refusing to export run with {report.total_command_errors} command errors "
            "(pass allow_errors=True to override)."
        )

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    state = load_world(world_path(run_dir))
    shutil.copy2(world_path(run_dir), out_dir / "world.json")
    if clock_path(run_dir).exists():
        shutil.copy2(clock_path(run_dir), out_dir / "clock.txt")
    if lake_path(run_dir).exists():
        shutil.copytree(lake_path(run_dir), out_dir / "lake")
    if repo_path(run_dir).exists():
        shutil.copytree(repo_path(run_dir), out_dir / "repo")

    (out_dir / "audit_report.md").write_text(format_audit_markdown(report), encoding="utf8")

    manifest = {
        "exported_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "source_run_dir": str(run_dir),
        "days_simulated": report.total_days,
        "final_sim_date": state.sim_date.isoformat(),
        "total_orders": report.total_orders,
        "total_write_outs": report.total_write_outs,
        "total_command_errors": report.total_command_errors,
    }
    (out_dir / "demo_manifest.json").write_text(
        f"{json.dumps(manifest, indent=2)}\n", encoding="utf8"
    )
    return out_dir
