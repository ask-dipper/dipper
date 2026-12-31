"""Structured per-day Flight Recorder (`days/day-NNN/`) for product-gap auditing."""

from __future__ import annotations

import json
import subprocess
from dataclasses import asdict
from pathlib import Path
from typing import Any

from dipper_sim.dipper_client import ChatTurnResult
from dipper_sim.director import DmKnobPatch
from dipper_sim.runner import TickResult, repo_path
from dipper_sim.world import WorldState


class FlightRecorder:
    """Writes structured per-day artifacts under `<run_dir>/days/day-NNN/`."""

    def __init__(self, run_dir: Path) -> None:
        self.run_dir = run_dir

    def day_dir(self, day_index: int) -> Path:
        """Directory for a specific simulated day's trace."""
        path = self.run_dir / "days" / f"day-{day_index:03d}"
        path.mkdir(parents=True, exist_ok=True)
        (path / "conversations").mkdir(exist_ok=True)
        (path / "renders").mkdir(exist_ok=True)
        return path

    def record_day(
        self,
        *,
        state: WorldState,
        tick: TickResult,
        episode_title: str | None,
        conversations: list[dict[str, Any]],
        day_api_calls: list[dict[str, Any]],
        dm_patch: DmKnobPatch | None,
    ) -> Path:
        """Write all Flight Recorder files for one simulated day."""
        out = self.day_dir(tick.day_index)

        # 1. world_knobs.json
        knobs_doc = {
            "day_index": tick.day_index,
            "sim_date": tick.sim_date.isoformat(),
            "knobs": state.knobs.model_dump(mode="json"),
            "dm_patch": dm_patch.model_dump(mode="json") if dm_patch is not None else None,
        }
        (out / "world_knobs.json").write_text(
            f"{json.dumps(knobs_doc, indent=2)}\n", encoding="utf8"
        )

        # 2. mock_api_calls.jsonl
        api_lines = "".join(f"{json.dumps(c, default=str)}\n" for c in day_api_calls)
        (out / "mock_api_calls.jsonl").write_text(api_lines, encoding="utf8")

        # 3. routines_and_alerts.jsonl
        sched_lines = "".join(
            f"{json.dumps({'sim_date': tick.sim_date.isoformat(), 'pass': p})}\n"
            for p in tick.schedules_ran
        )
        (out / "routines_and_alerts.jsonl").write_text(sched_lines, encoding="utf8")

        # 4. conversations/
        total_errors = 0
        for idx, conv in enumerate(conversations, start=1):
            persona_id = conv.get("persona", f"actor-{idx}")
            file_path = out / "conversations" / f"{idx:02d}-{persona_id}.json"
            file_path.write_text(f"{json.dumps(conv, indent=2, default=str)}\n", encoding="utf8")
            for turn in conv.get("turns", []):
                total_errors += len(turn.get("errors", []))

        # 5. git_diff.patch (best-effort when repo/ is a git repo)
        diff_text = _repo_git_diff(repo_path(self.run_dir))
        (out / "git_diff.patch").write_text(diff_text, encoding="utf8")

        # 6. day_summary.json
        summary = {
            "day_index": tick.day_index,
            "sim_date": tick.sim_date.isoformat(),
            "episode": episode_title,
            "orders": tick.orders,
            "order_lines": tick.order_lines,
            "returns": tick.returns,
            "stockout_units": tick.stockout_units,
            "pos_received": list(tick.pos_received),
            "schedules_ran": list(tick.schedules_ran),
            "mock_api_calls": len(day_api_calls),
            "conversations": len(conversations),
            "errors": total_errors,
            "dm_patched": dm_patch is not None,
        }
        (out / "day_summary.json").write_text(f"{json.dumps(summary, indent=2)}\n", encoding="utf8")
        return out


def serialize_turn(turn: ChatTurnResult) -> dict[str, Any]:
    """Convert a `ChatTurnResult` to a JSON-serializable dict."""
    return asdict(turn)


def _repo_git_diff(repo_dir: Path) -> str:
    if not (repo_dir / ".git").exists():
        return ""
    proc = subprocess.run(
        ["git", "diff", "HEAD"],
        cwd=repo_dir,
        capture_output=True,
        text=True,
        check=False,
    )
    return proc.stdout if proc.returncode == 0 else ""
