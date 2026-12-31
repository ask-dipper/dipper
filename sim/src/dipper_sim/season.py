"""Season runner orchestrating quiet days, episode days, DM updates, and Flight Recorder."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dipper_sim.checkpoint import create_checkpoint
from dipper_sim.dipper_client import DipperClient, SimulatedDipperClient
from dipper_sim.director import Director, RuleBasedDirector, apply_knob_patch
from dipper_sim.episodes import ARC1_PILOT_EPISODES, Episode
from dipper_sim.personas import (
    DEFAULT_PERSONAS,
    CoworkerBrain,
    Persona,
    PersonaId,
    ScriptedCoworker,
)
from dipper_sim.recorder import FlightRecorder, serialize_turn
from dipper_sim.runner import DEFAULT_PASSES, tick_day, world_path
from dipper_sim.world import load_world, save_world


@dataclass(frozen=True)
class SeasonSummary:
    """Aggregate summary of a completed simulation season or pilot."""

    days_run: int
    episode_days: int
    quiet_days: int
    checkpoints_created: tuple[str, ...]
    total_mock_api_calls: int
    total_errors: int


def _read_day_api_calls(run_dir: Path, start_line: int) -> tuple[list[dict[str, Any]], int]:
    audit_file = run_dir / "mock_api_calls.jsonl"
    if not audit_file.exists():
        return [], start_line
    lines = audit_file.read_text(encoding="utf8").splitlines()
    new_lines = lines[start_line:]
    return [json.loads(line) for line in new_lines if line.strip()], len(lines)


def _run_episode_conversation(
    episode: Episode,
    persona: Persona,
    sim_date: str,
    dipper: DipperClient,
    brain: CoworkerBrain,
) -> dict[str, Any]:
    history: list[dict[str, str]] = []
    turns: list[dict[str, Any]] = []
    conv_id: str | None = None

    for _ in range(episode.max_turns):
        msg = brain.next_message(persona, episode.goal, sim_date, history)
        if msg is None:
            break
        result = dipper.send_chat(persona.email, msg, conversation_id=conv_id)
        conv_id = result.conversation_id
        history.append({"role": "user", "content": msg})
        history.append({"role": "assistant", "content": result.assistant_reply})
        turns.append(serialize_turn(result))

    return {
        "episode": episode.title,
        "persona": persona.id,
        "email": persona.email,
        "conversation_id": conv_id,
        "turns": turns,
    }


def run_season(
    run_dir: Path,
    *,
    days: int = 30,
    episodes: tuple[Episode, ...] = ARC1_PILOT_EPISODES,
    personas: dict[PersonaId, Persona] | None = None,
    dipper: DipperClient | None = None,
    brain: CoworkerBrain | None = None,
    director: Director | None = None,
    run_dbt: bool = False,
    dbt_dir: Path | None = None,
    run_schedules: bool = False,
    dipper_dir: Path | None = None,
    database_url: str | None = None,
) -> SeasonSummary:
    """Run a multi-day simulation spanning quiet days and active episode days."""
    active_personas = personas or DEFAULT_PERSONAS
    client = dipper or SimulatedDipperClient(run_dir)
    coworker = brain or ScriptedCoworker()
    dm = director or RuleBasedDirector()
    recorder = FlightRecorder(run_dir)

    episodes_by_day: dict[int, list[Episode]] = {}
    for ep in episodes:
        episodes_by_day.setdefault(ep.day, []).append(ep)

    audit_cursor = 0
    if (run_dir / "mock_api_calls.jsonl").exists():
        audit_cursor = len(
            (run_dir / "mock_api_calls.jsonl").read_text(encoding="utf8").splitlines()
        )

    checkpoints: list[str] = []
    episode_days = 0
    quiet_days = 0
    total_api_calls = 0
    total_errors = 0

    for _ in range(days):
        upcoming_day = load_world(world_path(run_dir)).day_index + 1
        day_episodes = episodes_by_day.get(upcoming_day, [])

        if any(ep.checkpoint_before for ep in day_episodes):
            ckpt = create_checkpoint(
                run_dir,
                name=f"pre-day-{upcoming_day:03d}",
                database_url=database_url,
            )
            checkpoints.append(ckpt.name)

        tick = tick_day(
            run_dir,
            run_dbt=run_dbt,
            dbt_dir=dbt_dir,
            run_schedules=run_schedules,
            dipper_dir=dipper_dir,
            passes=DEFAULT_PASSES,
        )

        conversations: list[dict[str, Any]] = []
        if day_episodes:
            episode_days += 1
            for ep in day_episodes:
                persona = active_personas[ep.persona]
                conv = _run_episode_conversation(
                    ep, persona, tick.sim_date.isoformat(), client, coworker
                )
                conversations.append(conv)
                for turn in conv["turns"]:
                    total_errors += len(turn["errors"])
        else:
            quiet_days += 1

        day_api_calls, audit_cursor = _read_day_api_calls(run_dir, audit_cursor)
        total_api_calls += len(day_api_calls)

        state = load_world(world_path(run_dir))
        dm_patch = None
        if day_episodes:
            title = " / ".join(ep.title for ep in day_episodes)
            dm_patch = dm.decide(state, episode_title=title, day_api_calls=day_api_calls)
            if dm_patch is not None:
                apply_knob_patch(state, dm_patch)
                save_world(state, world_path(run_dir))

        recorder.record_day(
            state=state,
            tick=tick,
            episode_title=(" / ".join(ep.title for ep in day_episodes) if day_episodes else None),
            conversations=conversations,
            day_api_calls=day_api_calls,
            dm_patch=dm_patch,
        )

    return SeasonSummary(
        days_run=days,
        episode_days=episode_days,
        quiet_days=quiet_days,
        checkpoints_created=tuple(checkpoints),
        total_mock_api_calls=total_api_calls,
        total_errors=total_errors,
    )
