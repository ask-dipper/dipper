"""The fixture project's dbt build."""

from pathlib import Path

import pytest
from dbt.adapters.duckdb.connections import DuckDBConnectionManager
from dbt.adapters.factory import reset_adapters
from dbt.cli.main import cli

PROJECT = Path(__file__).parents[3] / "fixtures" / "client" / "transform"


def build_models(lake: Path, target: Path) -> None:
    """Run ``dbt build`` in the fixture project on ``lake``. A failed model or test raises."""
    project = ["--project-dir", str(PROJECT), "--log-level-file", "none"]
    profile = ["--profiles-dir", str(PROJECT), "--target-path", str(target)]
    with pytest.MonkeyPatch.context() as env:
        env.setenv("DIPPER_DUCKLAKE_CATALOG", str(lake / "catalog.duckdb"))
        env.setenv("DIPPER_LAKE_DATA_PATH", str(lake / "data"))
        _ = cli.main(["build", *project, *profile], standalone_mode=False)
    # dbt keeps its lake connection for the life of the process; tests then need the lake.
    reset_adapters()
    DuckDBConnectionManager.close_all_connections()
