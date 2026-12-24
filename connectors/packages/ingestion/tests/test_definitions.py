import json
from collections.abc import Mapping
from pathlib import Path

import pytest
from analytics_client_config.run_tags import CHECK_LANE, RULES_LANE, WORK_LANE
from dagster import Definitions

import analytics_ingestion
from analytics_ingestion.definitions import defs
from tests.source_environment import SOURCES, write_environment
from tests.test_kit import ducklake

type Tags = Mapping[str, str]

CHECKS = Path(__file__).parent / "client.yaml"


def test_installed_definitions_load(monkeypatch: pytest.MonkeyPatch) -> None:
    """The check configuration loads the jobs that need no source."""
    assert "site-packages" in Path(analytics_ingestion.__file__).parts
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(CHECKS))
    loaded = defs()
    Definitions.validate_loadable(loaded)
    assert {job.name for job in loaded.jobs or []} == {
        "source_table_drop",
        "google_sheets_tabs",
        "raw_look",
        "scaffold_check",
        "source_drop",
        "source_history_trim",
    }


@pytest.fixture
def every_job(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, Tags]:
    """Each job's tags for a client with every source, a pipe, and lake backup
    and moves on, so a job that only some clients have is held to them too."""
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
    return {job.name: job.tags or {} for job in defs().jobs or []}


def test_every_job_but_the_diagnostic_queues_in_a_lane(
    every_job: dict[str, Tags],
) -> None:
    # A lane and whether the run opens the warehouse are declared together
    # (ADR 0060).
    keys = WORK_LANE.keys()
    lanes = {
        name: {k: v for k, v in tags.items() if k in keys}
        for name, tags in every_job.items()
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
    elsewhere = {name for name, tags in lanes.items() if tags != WORK_LANE}
    assert not elsewhere, (
        f"{sorted(elsewhere)}: give each job WORK_LANE, or give it CHECK_LANE or "
        "RULES_LANE (analytics_client_config.run_tags) and name it above"
    )


def test_only_loads_are_ever_run_again(every_job: dict[str, Tags]) -> None:
    # The instance relaunches no run, unless its job says so (ADR 0102): a load
    # once, when it crashes. The backup and the jobs that delete say no
    # themselves, whatever the instance.
    after_a_crash = {
        "dagster/max_retries": "1",
        "dagster/retry_on_asset_or_op_failure": "false",
    }
    never = {
        "lake_backup",
        "lake_maintenance",
        "raw_upgrade",
        "source_check_drop",
        "source_drop",
        "source_history_trim",
        "source_table_drop",
    }
    retries = {
        name: {k: v for k, v in tags.items() if "retr" in k}
        for name, tags in every_job.items()
    }
    loads = {name for name in retries if name.endswith("_load")}
    assert {"pipe_helpdesk_load", "shopify_orders_load"} <= loads
    assert {name: tags for name, tags in retries.items() if tags} == {
        **dict.fromkeys(loads, after_a_crash),
        **dict.fromkeys(never, {"dagster/max_retries": "0"}),
    }


def test_the_backup_age_check_soon_frees_the_rules_lane(
    every_job: dict[str, Tags],
) -> None:
    # A hung storage call would hold up rules checks of drafts.
    assert every_job["lake_backup_freshness"]["dagster/max_runtime"] == "300"
