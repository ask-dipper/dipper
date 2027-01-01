"""DuckDB settings that keep a large load inside the run container's memory."""

import os
from pathlib import Path

import pytest

from analytics_ingestion.kit.runtime import cpus, target
from tests.test_kit import secrets


@pytest.mark.parametrize(
    ("quota", "expected"),
    [("200000 100000\n", 2), ("50000 100000\n", 1), ("max 100000\n", None)],
)
def test_cpus_follow_the_container_quota(
    tmp_path: Path, quota: str, expected: int | None
) -> None:
    """DuckDB counts the host's CPUs, so a container limited to two would
    run ten threads, each holding its own buffers."""
    cpu_max = tmp_path / "cpu.max"
    _ = cpu_max.write_text(quota)
    assert cpus(cpu_max) == (expected or os.cpu_count())
    assert cpus(tmp_path / "missing") == os.cpu_count()


def test_duckdb_loads_spill_and_use_only_the_container_cpus(tmp_path: Path) -> None:
    """A large merge stays inside the run's memory: one thread per CPU, no
    insertion order to hold, and a temporary directory in the load's state."""
    local = target(secrets(tmp_path, "fixture", {}), "fixture")
    pipeline = local.pipeline("fixture", "raw_fixture")
    with pipeline.sql_client() as client:
        rows = client.execute_sql(
            "select current_setting('threads'),"
            " current_setting('preserve_insertion_order'),"
            " current_setting('temp_directory'),"
            " current_setting('memory_limit')"
        )
    assert rows == [(cpus(), False, str(local.root / "duckdb.tmp"), "768.0 MiB")]


def test_a_local_target_loads_parquet(tmp_path: Path) -> None:
    """dlt's default for a DuckDB file, INSERT statements, took eight times
    as long to load the same rows."""
    env = secrets(tmp_path, "fixture", {})
    capabilities = target(env, "fixture").destination().capabilities()
    assert capabilities.preferred_loader_file_format == "parquet"


def test_destination_creates_state_folder_for_duckdb_spill_directory(
    tmp_path: Path,
) -> None:
    """Jobs such as raw_upgrade call destination() without pipeline();
    DuckDB fails to create duckdb.tmp if its parent folder does not exist."""
    local = target(secrets(tmp_path, "fixture", {}), "fixture")
    assert not local.root.exists()

    _ = local.destination()

    assert local.root.is_dir()
