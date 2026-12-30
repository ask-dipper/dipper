"""Day-level checkpointing and replay for fast bug-fix iteration."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path

from dipper_sim.runner import clock_path, lake_path, repo_path, world_path
from dipper_sim.world import WorldState, load_world


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _copy_dir(src: Path, dst: Path) -> None:
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)


def create_checkpoint(
    run_dir: Path,
    *,
    name: str | None = None,
    database_url: str | None = None,
) -> Path:
    """Snapshot `world.json`, `clock.txt`, `lake/`, `repo/`, and optional Postgres dump."""
    state = load_world(world_path(run_dir))
    label = name or f"day-{state.day_index:03d}"
    dest = run_dir / "checkpoints" / label
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True, exist_ok=True)

    shutil.copy2(world_path(run_dir), dest / "world.json")
    if clock_path(run_dir).exists():
        shutil.copy2(clock_path(run_dir), dest / "clock.txt")
    if lake_path(run_dir).exists():
        _copy_dir(lake_path(run_dir), dest / "lake")
    if repo_path(run_dir).exists():
        _copy_dir(repo_path(run_dir), dest / "repo")

    has_postgres = False
    if database_url:
        dump_file = dest / "postgres.sql"
        subprocess.run(
            [
                "pg_dump",
                "--clean",
                "--if-exists",
                "--no-owner",
                "--file",
                str(dump_file),
                database_url,
            ],
            check=True,
        )
        has_postgres = True

    manifest = {
        "label": label,
        "day_index": state.day_index,
        "sim_date": state.sim_date.isoformat(),
        "created_at": datetime.now(UTC).isoformat(),
        "world_sha256": _sha256(dest / "world.json"),
        "has_lake": (dest / "lake").exists(),
        "has_repo": (dest / "repo").exists(),
        "has_postgres": has_postgres,
    }
    (dest / "manifest.json").write_text(f"{json.dumps(manifest, indent=2)}\n", encoding="utf8")
    return dest


def restore_checkpoint(
    run_dir: Path,
    checkpoint_dir: Path,
    *,
    database_url: str | None = None,
) -> WorldState:
    """Restore a simulation run directory from a previously saved checkpoint."""
    manifest_file = checkpoint_dir / "manifest.json"
    if not manifest_file.exists():
        raise FileNotFoundError(f"Checkpoint manifest not found: {manifest_file}")
    manifest = json.loads(manifest_file.read_text(encoding="utf8"))

    saved_world = checkpoint_dir / "world.json"
    if _sha256(saved_world) != manifest.get("world_sha256"):
        raise ValueError(f"Checkpoint integrity check failed for {saved_world}")

    run_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(saved_world, world_path(run_dir))

    saved_clock = checkpoint_dir / "clock.txt"
    if saved_clock.exists():
        shutil.copy2(saved_clock, clock_path(run_dir))

    saved_lake = checkpoint_dir / "lake"
    if saved_lake.exists():
        _copy_dir(saved_lake, lake_path(run_dir))

    saved_repo = checkpoint_dir / "repo"
    if saved_repo.exists():
        _copy_dir(saved_repo, repo_path(run_dir))

    dump_file = checkpoint_dir / "postgres.sql"
    if dump_file.exists() and database_url:
        subprocess.run(
            ["psql", "--set", "ON_ERROR_STOP=1", "--file", str(dump_file), database_url],
            check=True,
        )

    return load_world(world_path(run_dir))
