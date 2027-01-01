"""Published coverage: one row per source, written after the load it describes."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

import dlt
import pytest
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit.coverage import publish
from analytics_ingestion.kit.coverage_check import CHECK_SCHEMA, check
from analytics_ingestion.kit.writes import open_writes
from tests.duckdb_reads import raw_rows

NOON = datetime(2026, 11, 16, 12, tzinfo=UTC)


def duckdb(root: Path) -> Pipeline:
    return dlt.pipeline(
        "coverage",
        pipelines_dir=str(root / "state"),
        destination=dlt.destinations.duckdb(str(root / "warehouse.duckdb")),
        dataset_name="raw",
    )


def coverage(pipeline: Pipeline) -> dict[str, datetime]:
    """What a reader of the warehouse sees in ``pipelines.coverage``."""
    with pipeline.sql_client() as client:
        rows: Sequence[Sequence[object]] | None = client.execute_sql(
            "select source, complete_until from pipelines.coverage"
        )
    found: dict[str, datetime] = {}
    for source, until in rows or []:
        assert isinstance(until, datetime)
        assert str(source) not in found, "one row per source"
        found[str(source)] = until.astimezone(UTC)
    return found


def loaded(pipeline: Pipeline) -> Pipeline:
    _ = open_writes(pipeline).run(dlt.resource([{"value": 1}], name="rows"))
    return pipeline


def test_a_time_without_a_zone_is_refused(tmp_path: Path) -> None:
    pipeline = loaded(duckdb(tmp_path))

    with pytest.raises(ValueError, match="time zone"):
        publish(pipeline, "ga4", datetime(2026, 11, 16, 12))  # noqa: DTZ001  # the naive time is the case under test


def test_a_pending_load_package_blocks_the_record(tmp_path: Path) -> None:
    """A record must never claim data that has not loaded."""
    pipeline = loaded(duckdb(tmp_path))
    _ = pipeline.extract(dlt.resource([{"value": 2}], name="rows"))

    with pytest.raises(ValueError, match="pending"):
        publish(pipeline, "ga4", NOON)


def test_the_concurrency_check_publishes_from_each_process_and_cleans_up(
    tmp_path: Path,
) -> None:
    """Offline it runs one process on local DuckDB; against a
    client's warehouse it is the proof that sources can publish together."""
    env = {
        "ANALYTICS_ENVIRONMENT": "local",
        "ANALYTICS_INGESTION_STATE_ROOT": str(tmp_path),
    }

    assert check(env, workers=1, publishes=3) == {"coverage_check.worker_0": 3}

    database = tmp_path / "coverage_check" / "local" / "coverage_check.duckdb"
    assert (
        raw_rows(
            database,
            "select 1 from information_schema.schemata where schema_name = ?",
            CHECK_SCHEMA,
        )
        == []
    )
