import json
import subprocess
import sys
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


def test_code_location_leaves_warehouse_and_backup_clients_to_runs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Other tests have imported both, so load the location in a fresh interpreter.
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(CHECKS))
    probe = """
import sys
from analytics_ingestion.definitions import defs

defs().get_repository_def().get_all_jobs()
assert not {"duckdb", "boto3"}.intersection(sys.modules)
"""
    _ = subprocess.run([sys.executable, "-c", probe], check=True)


def test_installed_definitions_load(monkeypatch: pytest.MonkeyPatch) -> None:
    """The check configuration loads the jobs that need no source."""
    assert "site-packages" in Path(analytics_ingestion.__file__).parts
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(CHECKS))
    loaded = defs()
    Definitions.validate_loadable(loaded)
    assert {job.name for job in loaded.jobs or []} == {
        "source_table_drop",
        "source_table_empty",
        *SOURCE_JOBS,
        "raw_look",
        "scaffold_check",
        "source_drop",
        "source_history_adopt",
        "source_history_trim",
    }


def load_all_definitions(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Definitions:
    """A client with every source, a pipe, and lake backup enabled."""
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
    for name in (
        "source_check",
        "source_check_drop",
        "raw_look",
        "google_sheets_tabs",
        "bigquery_key_check",
        "snowflake_key_check",
        "shopify_connection_check",
    ):
        assert lanes.pop(name) == CHECK_LANE
    assert lanes.keys() >= {
        "lake_backup",
        "lake_compaction",
        "lake_maintenance",
        "pipe_helpdesk_load",
        "raw_upgrade",
    }
    elsewhere = {name for name, tags in lanes.items() if tags != WORK_LANE}
    assert not elsewhere, (
        f"{sorted(elsewhere)}: give each job WORK_LANE, or give it CHECK_LANE or "
        "RULES_LANE (analytics_client_config.run_tags) and name it above"
    )


def test_only_loads_are_ever_run_again(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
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
        "source_history_adopt",
        "source_history_trim",
        "source_table_drop",
        "source_table_empty",
    }
    retries = {
        job.name: {k: v for k, v in (job.tags or {}).items() if "retr" in k}
        for job in load_all_definitions(monkeypatch, tmp_path).jobs or []
    }
    loads = {name for name in retries if name.endswith("_load")}
    assert {"pipe_helpdesk_load", "shopify_orders_load"} <= loads
    assert {name: tags for name, tags in retries.items() if tags} == {
        **dict.fromkeys(loads, after_a_crash),
        **dict.fromkeys(never, {"dagster/max_retries": "0"}),
    }


def test_discount_codes_have_time_to_page_and_merge(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    loaded = load_all_definitions(monkeypatch, tmp_path)
    job = loaded.resolve_job_def("shopify_discounts_load")
    assert job.tags["dagster/max_runtime"] == str(5 * 60 * 60)


def test_large_prequel_deliveries_can_finish_in_one_run(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # One delivery can be an entire history. Even a one-day request has
    # to process it all before dlt can merge the checked versions.
    loaded = load_all_definitions(monkeypatch, tmp_path)
    job = loaded.resolve_job_def("postscript_prequel_load")
    assert job.tags["dagster/max_runtime"] == str(12 * 60 * 60)


def test_the_backup_age_check_soon_frees_the_rules_lane(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # A hung storage call would hold up rules checks of drafts.
    loaded = load_all_definitions(monkeypatch, tmp_path)
    job = loaded.resolve_job_def("lake_backup_freshness")
    assert job.tags["dagster/max_runtime"] == "300"
