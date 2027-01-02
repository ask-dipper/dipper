"""The shared source kit: settings files, destination and job."""

import json
from datetime import UTC, datetime, time
from pathlib import Path
from typing import cast

import dagster as dg
import pytest
from analytics_client_config import WAREHOUSES, Cadence, Refresh

from analytics_ingestion.kit.crons import cron
from analytics_ingestion.kit.dagster import (
    ScheduleSpec,
    cadence_tags,
    refresh_schedule,
)
from analytics_ingestion.kit.runtime import read_settings, target
from analytics_ingestion.kit.warehouses import ADAPTERS
from tests.client_files import serving as client_serving
from tests.dagster_runs import tick
from tests.source_environment import SNOWFLAKE_KEY


def secrets(root: Path, source: str, value: object) -> dict[str, str]:
    folder = root / "secrets"
    folder.mkdir(exist_ok=True)
    (folder / f"{source}.json").write_text(json.dumps(value))
    return {
        "ANALYTICS_ENVIRONMENT": "local",
        "ANALYTICS_SOURCE_SECRETS_ROOT": str(folder),
        "ANALYTICS_INGESTION_STATE_ROOT": str(root / "state"),
    }


@pytest.mark.parametrize("content", ["", "[1]", '{"token": "s3cr3t-fixture'])
def test_invalid_settings_file_does_not_leak(tmp_path: Path, content: str) -> None:
    env = secrets(tmp_path, "fixture", {})
    (tmp_path / "secrets" / "fixture.json").write_text(content)
    with pytest.raises(ValueError, match="fixture.json") as error:
        _ = read_settings(env, "fixture")
    assert "s3cr3t" not in str(error.value)


def serving(root: Path) -> dict[str, str]:
    """A development environment with a client.yaml."""
    return (
        secrets(root, "fixture", {})
        | client_serving(root)
        | {"ANALYTICS_ENVIRONMENT": "development"}
    )


SNOWFLAKE = {
    "SNOWFLAKE_ACCOUNT": "account",
    "SNOWFLAKE_USER": "loader",
    "SNOWFLAKE_ROLE": "loader_role",
    "SNOWFLAKE_DATABASE": "development",
    "SNOWFLAKE_WAREHOUSE": "loader_warehouse",
}


def snowflake(root: Path) -> dict[str, str]:
    """A development environment on Snowflake, with a private key file."""
    key = root / "key.pem"
    _ = key.write_text(SNOWFLAKE_KEY)
    return serving(root) | SNOWFLAKE | {"SNOWFLAKE_PRIVATE_KEY_PATH": str(key)}


def test_every_warehouse_has_an_adapter() -> None:
    assert set(ADAPTERS) == set(WAREHOUSES)


def test_remote_target_loads_snowflake_when_client_yaml_names_it(
    tmp_path: Path,
) -> None:
    env = snowflake(tmp_path)
    remote = target(env, "fixture")
    assert remote.credential_files() == [
        ("SNOWFLAKE_PRIVATE_KEY_PATH", tmp_path / "key.pem")
    ]
    assert remote.pipeline("fixture", "raw_fixture").destination.destination_type == (
        "dlt.destinations.snowflake"
    )
    del env["SNOWFLAKE_ROLE"]
    with pytest.raises(ValueError, match="SNOWFLAKE_ROLE"):
        _ = target(env, "fixture")


# client.yaml lists only toolkit sources, so a real name stands in for a fixture.
SOURCE = "okendo"
JOB = "fixture_capture"


def timer(
    refresh: Cadence = "daily", time_zone: str = "UTC", at: time | None = None
) -> dg.ScheduleDefinition:
    return refresh_schedule(
        ScheduleSpec(JOB, cadence_tags(SOURCE), "Reload fixture snapshots."),
        Refresh(refresh, at),
        time_zone,
    )


def test_a_schedule_runs_the_job_at_the_client_cadence() -> None:
    daily = timer()
    assert daily.name == "fixture_capture_refresh_schedule"
    assert daily.job_name == JOB
    assert daily.cron_schedule == "20 6 * * *"
    assert daily.execution_timezone == "UTC"
    assert daily.default_status == dg.DefaultScheduleStatus.STOPPED
    assert daily.tags == {
        "analytics/calendar": "{}",
        "analytics/schedule-role": "refresh",
        "analytics/cadence-setting": "sources.okendo.schedule.refresh",
        "analytics/cadences": "daily weekly",
        "analytics/time-setting": "sources.okendo.schedule.at",
    }
    assert daily.description == "Reload fixture snapshots."
    assert timer("weekly").cron_schedule == "20 6 * * 0"
    assert timer(time_zone="America/New_York").execution_timezone == (
        "America/New_York"
    )


@pytest.mark.parametrize(
    ("cadence", "expected"),
    [
        ("every_5_minutes", "0-59/5 * * * *"),
        ("every_15_minutes", "5-59/15 * * * *"),
        ("every_30_minutes", "20-59/30 * * * *"),
        ("hourly", "20 * * * *"),
        ("daily", "20 6 * * *"),
        ("weekly", "20 6 * * 0"),
    ],
)
def test_a_cadence_becomes_a_cron_offset_by_the_schedule_name(
    cadence: Cadence, expected: str
) -> None:
    assert cron(cadence, "fixture_capture_refresh_schedule") == expected


def test_cron_rejects_an_unknown_cadence() -> None:
    with pytest.raises(ValueError, match="fortnightly.*daily.*weekly"):
        cron(cast(Cadence, "fortnightly"), "probe")


def test_a_schedule_skips_while_a_run_is_canceling() -> None:
    at = datetime(2026, 2, 1, tzinfo=UTC)
    assert tick(timer(), at).requests
    result = tick(timer(), at, running=JOB, status=dg.DagsterRunStatus.CANCELING)
    assert not result.requests and result.skip_message
