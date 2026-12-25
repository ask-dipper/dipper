"""Maintenance, compaction and trims on a DuckLake MotherDuck hosts (ADR 0105).

MotherDuck itself is checked live. Here a local DuckLake under the name of a
MotherDuck database shows that every statement names that database and that
none needs the client's own catalog.
"""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path

import dlt
import pytest
from analytics_client_config import parse
from dlt.destinations.impl.ducklake.configuration import DuckLakeCredentials

from analytics_ingestion.defs import (
    lake_backup,
    lake_compaction,
    lake_maintenance,
    lake_relocation,
)
from analytics_ingestion.kit.lake_compaction import compact
from analytics_ingestion.kit.lake_maintenance import Keep, maintain
from analytics_ingestion.kit.runtime import OWN_LAKE, Catalog, target
from tests.test_kit import ducklake, serving
from tests.test_lake_maintenance_job import LAKE, PRODUCTION
from tests.test_motherduck_target import motherduck

BRAND = Catalog("brand_development", hosted=True)
MOTHERDUCK = LAKE.replace("ducklake", "motherduck")


def test_a_target_names_the_catalog_its_upkeep_works_on(tmp_path: Path) -> None:
    assert target(motherduck(tmp_path), "fixture").catalog == BRAND
    assert target(ducklake(tmp_path), "fixture").catalog == OWN_LAKE
    with pytest.raises(ValueError, match="not a DuckLake"):
        _ = target(
            serving(tmp_path, "motherduck") | {"ANALYTICS_ENVIRONMENT": "local"}, "x"
        ).catalog


def test_motherduck_is_kept_and_compacted_but_not_backed_up_or_moved() -> None:
    config = parse(MOTHERDUCK)
    kept = lake_maintenance.build_definitions(config, PRODUCTION)
    assert kept.resolve_schedule_def(lake_maintenance.SCHEDULE_NAME)
    compacted = lake_compaction.build_definitions(config, PRODUCTION)
    assert compacted.resolve_schedule_def(lake_compaction.SCHEDULE_NAME)
    env = {
        **PRODUCTION,
        lake_backup.ARCHIVE_URI: "s3://fixture/backup/",
        "DUCKLAKE_MOVE_BUCKET": "s3://fixture/lake/",
    }
    assert not lake_backup.build_definitions(config, env).jobs
    assert not lake_relocation.build_definitions(config, env).jobs


def test_upkeep_works_on_the_hosted_database_by_its_own_name(tmp_path: Path) -> None:
    pipeline = dlt.pipeline(
        "hosted",
        pipelines_dir=str(tmp_path / "state"),
        destination=dlt.destinations.ducklake(
            DuckLakeCredentials(
                ducklake_name=BRAND.name,
                catalog=f"duckdb:///{tmp_path}/catalog.duckdb",
                storage=str(tmp_path / "files"),
            )
        ),
        dataset_name="raw",
    )
    for start in (0, 100):
        batch = [{"id": start + n} for n in range(100)]
        _ = pipeline.run(batch, table_name="items", write_disposition="append")
    with pipeline.sql_client() as client:
        _ = client.execute_sql("delete from items where id < 20")

    done = compact(pipeline.destination, ("raw",), BRAND)
    assert done.rewritten >= 1

    later = datetime.now(UTC) + timedelta(days=8)
    kept = maintain(pipeline.destination, Keep(7, timedelta(hours=1)), later, BRAND)

    assert kept.snapshots >= 1
    assert kept.files >= 1
    with pipeline.sql_client() as client:
        rows: Sequence[Sequence[object]] | None = client.execute_sql(
            "select count(*), min(id) from items"
        )
    assert rows == [(180, 20)]
