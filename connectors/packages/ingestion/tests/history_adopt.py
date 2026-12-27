"""Run the ``source_history_adopt`` job on a copy a test changes."""

from collections.abc import Mapping
from pathlib import Path

import dagster as dg
import duckdb

from analytics_ingestion.defs.source_history_adopt import OP_NAME, job


def run_adoption(
    instance: dg.DagsterInstance, mode: str, ask: Mapping[str, str]
) -> dg.ExecuteInProcessResult:
    return job.execute_in_process(
        instance=instance,
        run_config={"ops": {OP_NAME: {"config": {**ask, "mode": mode}}}},
        raise_on_error=False,
    )


def problem(result: dg.ExecuteInProcessResult) -> str:
    """Why the run failed."""
    [event] = [e for e in result.all_events if e.is_step_failure]
    failure = event.step_failure_data.user_failure_data
    assert failure is not None
    return failure.description or ""


def warehouse(root: Path, sql: str) -> None:
    """Change the copy in the DuckDB warehouse under ``root``."""
    [path] = root.rglob("*.duckdb")
    with duckdb.connect(str(path)) as db:
        _ = db.execute(sql)
