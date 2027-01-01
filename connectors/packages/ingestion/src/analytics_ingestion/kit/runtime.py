"""Conventions every kit source shares: settings file and destination.

A source named ``<source>`` is enabled by listing it in client.yaml.
Its credentials and settings live in one plain or encrypted JSON object at
``<secrets root>/<source>.json``. The local target loads
``<state root>/<source>/local/<source>.duckdb``, which local dbt attaches
(ADR 0029); development and production load the serving warehouse client.yaml
names, through its adapter (``kit.warehouses``).
CI uses fixtures only.
"""

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

import dlt
from analytics_client_config import (
    RUNTIME_ENVIRONMENTS,
    load,
)
from dlt.destinations.impl.duckdb.configuration import DuckDbCredentials
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit.progress import ProgressLog
from analytics_ingestion.kit.source_encryption import KEY_PATH, read_file
from analytics_ingestion.kit.warehouses import (
    ADAPTERS,
    WarehouseAdapter,
    WarehouseDestination,
)

STATE_ROOT = "/var/lib/analytics/ingestion"
SECRETS_ROOT = "/run/secrets/sources"
SECRETS_ROOT_VARIABLE = "ANALYTICS_SOURCE_SECRETS_ROOT"
NAME = re.compile(r"[a-z][a-z0-9_]*")
# The CPU quota of this process's cgroup (v2), as Docker sets it.
CPU_MAX = Path("/sys/fs/cgroup/cpu.max")


def resource_tag(source: str) -> str:
    """The exclusive-resource tag of ``source``'s loads and of every job that
    rewrites what they wrote (``kit.dagster.hold``)."""
    return re.sub(r"[._]", "-", source)


def cpus(cpu_max: Path = CPU_MAX) -> int:
    """The CPUs this process may use: its container's quota where one is set.
    DuckDB counts the host's CPUs, and each thread holds its own buffers."""
    host = os.cpu_count() or 1
    try:
        quota, period = cpu_max.read_text().split()
    except (OSError, ValueError):
        return host
    if quota == "max":
        return host
    return max(1, min(host, int(quota) // int(period)))


def _duckdb_settings(root: Path) -> dict[str, object]:
    """DuckDB settings that keep a large load inside the run's memory: one
    thread per CPU, no insertion order to hold, and somewhere to spill."""
    return {
        "threads": cpus(),
        # The 2 GiB run also holds Dagster, dlt and allocations
        # outside DuckDB's buffer manager. Spill large merges to leave room.
        "memory_limit": "768MiB",
        "preserve_insertion_order": False,
        "temp_directory": str(root / "duckdb.tmp"),
    }


def _absolute(env: Mapping[str, str], name: str, default: str) -> Path:
    path = Path(env.get(name, "").strip() or default)
    if not path.is_absolute():
        raise ValueError(f"{name} must be an absolute path")
    return path


def state_root(env: Mapping[str, str]) -> Path:
    """Durable state folder of every source."""
    return _absolute(env, "ANALYTICS_INGESTION_STATE_ROOT", STATE_ROOT)


def settings_path(env: Mapping[str, str], source: str) -> Path:
    return _absolute(env, SECRETS_ROOT_VARIABLE, SECRETS_ROOT) / (f"{source}.json")


def read_settings(
    env: Mapping[str, str],
    source: str,
    *,
    pipe_hosts: frozenset[str] | None = None,
) -> dict[str, object]:
    """A queued draft and the published pipe may have different destinations."""
    key = env.get(KEY_PATH, "").strip()
    payload = read_file(settings_path(env, source), key)
    approved = frozenset(payload.pipe_hosts) if payload.pipe_hosts else None
    if key and approved != pipe_hosts:
        raise ValueError(
            f"{payload.file}: encrypted settings do not match the confirmed pipe hosts"
        )
    return payload.settings


@dataclass(frozen=True)
class Target:
    """Where one source loads in this environment, and its dlt state directory."""

    source: str
    environment: str
    root: Path
    # None selects the local DuckDB file; otherwise client.yaml's warehouse.
    warehouse: WarehouseAdapter | None = field(repr=False)

    @property
    def duckdb_path(self) -> Path:
        return self.root / f"{self.source}.duckdb"

    def credential_files(self) -> list[tuple[str, Path]]:
        return [] if self.warehouse is None else self.warehouse.credential_files()

    def pipeline(self, name: str, dataset: str) -> Pipeline:
        """Callers serialize runs of this pipeline (one exclusive-resource tag)
        and the steps within a run (``kit.dagster.load_job``)."""
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        return dlt.pipeline(
            pipeline_name=name,
            pipelines_dir=str(self.root),
            destination=self.destination(),
            dataset_name=dataset,
            progress=ProgressLog(),
        )

    def existing(self) -> dlt.destinations.duckdb | WarehouseDestination | None:
        """``destination()`` for work that must find data, never make it: None
        on the local target until a load has made the DuckDB file, which
        opening would create. A warehouse always exists."""
        if self.warehouse is None and not self.duckdb_path.is_file():
            return None
        return self.destination()

    def destination(self) -> dlt.destinations.duckdb | WarehouseDestination:
        """The dlt destination of this target. On the local target, opening
        it creates the DuckDB file when there is none; ``existing`` doesn't."""
        if self.warehouse is not None:
            return self.warehouse.destination()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        credentials = DuckDbCredentials(
            str(self.duckdb_path), global_config=_duckdb_settings(self.root)
        )
        return dlt.destinations.duckdb(
            credentials, preferred_loader_file_format="parquet"
        )


def source_state(env: Mapping[str, str], source: str) -> Path:
    """The state removed when this source's stored data is deleted."""
    environment = env.get("ANALYTICS_ENVIRONMENT", "")
    if environment not in RUNTIME_ENVIRONMENTS:
        raise ValueError(
            "ANALYTICS_ENVIRONMENT must be local, development or production; "
            "ci uses fixtures"
        )
    return state_root(env) / source / environment


def target(env: Mapping[str, str], source: str) -> Target:
    """Validate the environment and destination before any source access.

    The local target loads a DuckDB file. Development and production load the
    warehouse client.yaml names, with that environment's credentials."""
    root = source_state(env, source)
    environment = env["ANALYTICS_ENVIRONMENT"]
    if environment == "local":
        return Target(source, environment, root, None)
    warehouse = ADAPTERS[load(env).warehouse](env)
    return Target(source, environment, root, warehouse)


def readable(path: Path) -> bool:
    return path.is_file() and os.access(path, os.R_OK)
