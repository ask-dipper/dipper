"""DuckDB settings that keep a large load inside the run container's memory."""

import os
from pathlib import Path

import pytest

from analytics_ingestion.kit.runtime import cpus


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
