import subprocess
import sys
from pathlib import Path

from dagster import Definitions

import analytics_transformations
from analytics_transformations.definitions import defs


def test_installed_definitions_load() -> None:
    assert "site-packages" in Path(analytics_transformations.__file__).parts
    Definitions.validate_loadable(defs())


def test_code_location_leaves_the_snowflake_client_to_runs() -> None:
    # Start with no warehouse modules cached by the other tests.
    probe = """
import sys
from analytics_transformations.definitions import defs

defs().get_repository_def().get_all_jobs()
assert "snowflake.connector" not in sys.modules
"""
    _ = subprocess.run([sys.executable, "-c", probe], check=True)


def test_every_job_but_the_diagnostic_queues_in_a_lane() -> None:
    jobs = defs().jobs or []
    lanes = {job.name: (job.tags or {}).get("analytics/run-lane") for job in jobs}
    assert lanes.pop("scaffold_check") is None
    assert lanes.pop("dbt_check") == "check"
    assert lanes.pop("dbt_check_drop") == "check"
    assert lanes.pop("dbt_check_sweep") == "check"
    assert lanes.pop("dbt_check_keep") == "rules"
    assert lanes.pop("dbt_rules") == "rules"
    assert lanes.pop("dbt_staging_owners") == "rules"
    assert lanes
    elsewhere = {name for name, lane in lanes.items() if lane != "work"}
    assert not elsewhere, (
        f"{sorted(elsewhere)}: give each job WORK_LANE, or give it CHECK_LANE or "
        "RULES_LANE (analytics_client_config.run_tags) and name it above"
    )


def test_only_the_docs_job_is_ever_run_again() -> None:
    # The instance relaunches no run, unless its job says so (ADR 0102). The
    # jobs that delete say no themselves, whatever the instance.
    retries = {
        job.name: {k: v for k, v in (job.tags or {}).items() if "retr" in k}
        for job in defs().jobs or []
    }
    assert {name: tags for name, tags in retries.items() if tags} == {
        "dbt_docs": {"dagster/max_retries": "2"},
        "dbt_check_drop": {"dagster/max_retries": "0"},
        "dbt_check_sweep": {"dagster/max_retries": "0"},
        "dbt_model_drop": {"dagster/max_retries": "0"},
    }


def test_the_build_and_the_docs_job_never_overlap() -> None:
    jobs = {job.name: job.tags or {} for job in defs().jobs or []}
    writers = {
        name: tags.get("analytics/exclusive-resource")
        for name, tags in jobs.items()
        if tags.get("analytics/run-lane") == "work"
    }
    assert jobs["dbt_check"]["analytics/exclusive-resource"] == "dbt_project"
    assert "analytics/exclusive-resource" not in jobs["dbt_rules"]
    assert writers
    assert set(writers.values()) == {"dbt_project"}


def test_only_the_rules_check_and_the_diagnostic_leave_the_warehouse_alone() -> None:
    # The instance limits runs that open the warehouse to its writers, so a
    # rules check runs beside a load even on DuckDB (ADR 0060).
    jobs = {job.name: job.tags or {} for job in defs().jobs or []}
    free = {
        name
        for name, tags in jobs.items()
        if tags.get("analytics/uses-warehouse") != "true"
    }
    assert free == {
        "dbt_check_keep",
        "dbt_rules",
        "dbt_staging_owners",
        "scaffold_check",
    }


def test_no_job_runs_longer_than_the_instance_lets_a_run_with_no_limit() -> None:
    # deploy/dagster/instance.yaml stops a run without a limit after 6 hours.
    # The build sets its own, shorter limit.
    limits = {
        job.name: int((job.tags or {}).get("dagster/max_runtime", 6 * 60 * 60))
        for job in defs().jobs or []
    }
    assert limits.pop("dbt_build") == 4 * 60 * 60
    assert max(limits.values()) <= 6 * 60 * 60
