"""Tests for day-level checkpointing and deterministic replay."""

from __future__ import annotations

from datetime import date
from pathlib import Path

from dipper_sim.checkpoint import create_checkpoint, restore_checkpoint
from dipper_sim.lake import open_lake
from dipper_sim.runner import clock_path, init_run, lake_path, repo_path, tick_day, world_path
from dipper_sim.world import load_world


def test_checkpoint_and_deterministic_replay(tmp_path: Path) -> None:
    fake_repo = tmp_path / "fixture-repo"
    fake_repo.mkdir()
    (fake_repo / "access.yaml").write_text("people: []\n", encoding="utf8")

    run_dir = tmp_path / "run"
    init_run(
        run_dir,
        start_date=date(2026, 3, 1),
        history_days=30,
        seed=99,
        repo_source=fake_repo,
    )

    # Advance 10 days and snapshot Day 10
    for _ in range(10):
        tick_day(run_dir)

    day10_world = load_world(world_path(run_dir))
    day10_clock = clock_path(run_dir).read_text(encoding="utf8")
    with open_lake(lake_path(run_dir), read_only=True) as conn:
        day10_orders = conn.execute(
            "select count(*) from acme_staging.stg_shopify_orders__orders"
        ).fetchone()[0]

    ckpt = create_checkpoint(run_dir)
    assert ckpt.name == "day-010"

    # Mutate repo and advance 5 more days (capturing Day 11 result to compare replay)
    day11_first = tick_day(run_dir)
    (repo_path(run_dir) / "notes.txt").write_text("mutated on day 11\n", encoding="utf8")
    for _ in range(4):
        tick_day(run_dir)

    assert load_world(world_path(run_dir)).day_index == 15

    # Restore Day 10 checkpoint
    restored = restore_checkpoint(run_dir, ckpt)
    assert restored == day10_world
    assert clock_path(run_dir).read_text(encoding="utf8") == day10_clock
    assert not (repo_path(run_dir) / "notes.txt").exists()

    with open_lake(lake_path(run_dir), read_only=True) as conn:
        restored_orders = conn.execute(
            "select count(*) from acme_staging.stg_shopify_orders__orders"
        ).fetchone()[0]
    assert restored_orders == day10_orders

    # Replaying Day 11 produces identical deterministic results
    day11_replay = tick_day(run_dir)
    assert day11_replay == day11_first
