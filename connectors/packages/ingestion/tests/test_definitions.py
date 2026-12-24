import json
from pathlib import Path

import pytest
from analytics_client_config.run_tags import CHECK_LANE, RULES_LANE, WORK_LANE
from dagster import Definitions

import analytics_ingestion
from analytics_ingestion.definitions import defs
from tests.source_environment import SOURCES, write_environment
from tests.test_kit import ducklake
from tests.test_source_contract import SOURCE_JOBS

CHECKS = Path(__file__).parent / "client.yaml"


def test_installed_definitions_load(monkeypatch: pytest.MonkeyPatch) -> None:
    """The check configuration loads the jobs that need no source."""
    assert "site-packages" in Path(analytics_ingestion.__file__).parts
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(CHECKS))
    loaded = defs()
    Definitions.validate_loadable(loaded)
    assert {job.name for job in loaded.jobs or []} == {
        "source_table_drop",
        *SOURCE_JOBS,
        "raw_look",
        "scaffold_check",
        "source_drop",
        "source_history_trim",
    }


def load_all_definitions(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Definitions:
    """A client with every source, a pipe, lake backup and lake moves enabled."""
    body = f"sources: {json.dumps(SOURCES)}\npipes:\n  helpdesk:\n"
    env = {
        **ducklake(tmp_path),
        **write_environment(monkeypatch, tmp_path, body),
        "ANALYTICS_ENVIRONMENT": "production",
        "ANALYTICS_CLIENT_REPO": "/srv/client",
        "DUCKLAKE_BACKUP_URI": "s3://archive/client/",
        "DUCKLAKE_BACKUP_CRON": "0 2 * * *",
        "DUCKLAKE_BACKUP_RETENTION_DAYS": "7",
        "DUCKLAKE_BACKUP_MAX_AGE_HOURS": "26",
        "DUCKLAKE_MOVE_BUCKET": "s3://lake/client/",
    }
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    config = tmp_path / "client.yaml"
    _ = config.write_text(
        config.read_text().replace("warehouse: snowflake", "warehouse: ducklake")
    )
    return defs()


def test_every_job_but_the_diagnostic_queues_in_a_lane(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    loaded = load_all_definitions(monkeypatch, tmp_path)
    # A lane and whether the run opens the warehouse are declared together.
    keys = WORK_LANE.keys()
    lanes = {
        job.name: {k: v for k, v in (job.tags or {}).items() if k in keys}
        for job in loaded.jobs or []
    }

    assert lanes.pop("scaffold_check") == {}
    assert lanes.pop("lake_backup_freshness") == RULES_LANE
    for name in ("source_check", "source_check_drop", "raw_look", "google_sheets_tabs"):
        assert lanes.pop(name) == CHECK_LANE
    assert lanes.keys() >= {
        "lake_backup",
        "lake_compaction",
        "lake_maintenance",
        "lake_move",
        "lake_rollback",
        "pipe_helpdesk_load",
        "raw_upgrade",
    }
    assert {name for name, tags in lanes.items() if tags != WORK_LANE} == set()
