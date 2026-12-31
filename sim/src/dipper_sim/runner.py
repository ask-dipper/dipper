"""Orchestration for initializing a simulation run and advancing daily ticks."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from dipper_sim.generator import DayBatch, apply_day_to_lake, generate_day, seed_history
from dipper_sim.world import WorldState, default_world, load_world, save_world

DEFAULT_PASSES: tuple[str, ...] = ("checks", "routines", "summaries", "work")


@dataclass(frozen=True)
class TickResult:
    """Summary of one simulated day tick."""

    day_index: int
    sim_date: date
    clock_iso: str
    orders: int
    order_lines: int
    returns: int
    stockout_units: int
    pos_received: tuple[str, ...]
    schedules_ran: tuple[str, ...]


def world_path(run_dir: Path) -> Path:
    """Path to `world.json` inside a run folder."""
    return run_dir / "world.json"


def clock_path(run_dir: Path) -> Path:
    """Path to the `DIPPER_SIM_CLOCK_FILE` inside a run folder."""
    return run_dir / "clock.txt"


def lake_path(run_dir: Path) -> Path:
    """Path to the DuckLake directory inside a run folder."""
    return run_dir / "lake"


def repo_path(run_dir: Path) -> Path:
    """Path to the client git repo copy inside a run folder."""
    return run_dir / "repo"


def write_clock_file(path: Path, sim_date: date, *, hour_utc: int = 14) -> str:
    """Atomically write `DIPPER_SIM_CLOCK_FILE` with an ISO-8601 UTC timestamp."""
    stamp = datetime(sim_date.year, sim_date.month, sim_date.day, hour_utc, 0, 0, tzinfo=UTC)
    iso = stamp.isoformat().replace("+00:00", "Z")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".txt.tmp")
    tmp.write_text(f"{iso}\n", encoding="utf8")
    os.replace(tmp, path)
    return iso


def init_run(
    run_dir: Path,
    *,
    start_date: date,
    history_days: int = 150,
    seed: int = 42,
    repo_source: Path | None = None,
) -> tuple[WorldState, dict[str, int]]:
    """Initialize a fresh simulation run directory with pre-baked history."""
    run_dir.mkdir(parents=True, exist_ok=True)
    state = default_world(start_date, history_days=history_days, seed=seed)
    counts = seed_history(lake_path(run_dir), state)

    if repo_source is not None:
        dest = repo_path(run_dir)
        if dest.exists():
            shutil.rmtree(dest)
        shutil.copytree(repo_source, dest)

    save_world(state, world_path(run_dir))
    write_clock_file(clock_path(run_dir), state.sim_date)
    return state, counts


def _run_dbt(lake_dir: Path, dbt_dir: Path) -> None:
    env = {
        **os.environ,
        "DIPPER_DUCKLAKE_CATALOG": str(lake_dir / "catalog.duckdb"),
        "DIPPER_LAKE_DATA_PATH": str(lake_dir / "data"),
    }
    subprocess.run(
        ["uv", "run", "--locked", "--group", "acme", "dbt", "build", "--quiet"],
        cwd=dbt_dir,
        env=env,
        check=True,
    )


def _run_dipper_passes(
    dipper_dir: Path,
    clock_file: Path,
    *,
    as_email: str,
    passes: tuple[str, ...],
) -> tuple[str, ...]:
    env = {**os.environ, "DIPPER_SIM_CLOCK_FILE": str(clock_file.resolve())}
    ran: list[str] = []
    for pass_name in passes:
        payload = json.dumps({"pass": pass_name})
        subprocess.run(
            ["pnpm", "dipper", "--as", as_email, "schedule.run", payload],
            cwd=dipper_dir,
            env=env,
            check=True,
        )
        ran.append(pass_name)
    return tuple(ran)


def tick_day(
    run_dir: Path,
    *,
    run_dbt: bool = False,
    dbt_dir: Path | None = None,
    run_schedules: bool = False,
    dipper_dir: Path | None = None,
    as_email: str = "maya@acme.com",
    passes: tuple[str, ...] = DEFAULT_PASSES,
) -> TickResult:
    """Advance the simulation by one day, append to DuckLake, and update the sim clock."""
    state = load_world(world_path(run_dir))
    next_date = state.sim_date + timedelta(days=1)
    state.day_index += 1
    state.sim_date = next_date

    batch: DayBatch = generate_day(state, next_date, mutate_inventory=True)
    apply_day_to_lake(lake_path(run_dir), batch, state)
    save_world(state, world_path(run_dir))
    iso = write_clock_file(clock_path(run_dir), next_date)

    if run_dbt:
        if dbt_dir is None:
            raise ValueError("dbt_dir is required when run_dbt=True")
        _run_dbt(lake_path(run_dir), dbt_dir)

    ran_passes: tuple[str, ...] = ()
    if run_schedules:
        if dipper_dir is None:
            raise ValueError("dipper_dir is required when run_schedules=True")
        ran_passes = _run_dipper_passes(
            dipper_dir,
            clock_path(run_dir),
            as_email=as_email,
            passes=passes,
        )

    return TickResult(
        day_index=state.day_index,
        sim_date=next_date,
        clock_iso=iso,
        orders=len(batch.orders),
        order_lines=len(batch.order_lines),
        returns=len(batch.return_headers),
        stockout_units=batch.stockout_units_total,
        pos_received=tuple(batch.pos_received),
        schedules_ran=ran_passes,
    )
