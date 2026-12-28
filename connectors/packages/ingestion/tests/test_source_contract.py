"""What every source's definitions promise, loaded together as the code location
loads them: every settings file present and every source listed."""

import json
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config import LANES
from analytics_client_config.run_tags import JOB_ROLE, LOADS_RAW
from dagster._core.definitions.assets.job.asset_job import IMPLICIT_ASSET_JOB_NAME

from analytics_ingestion.definitions import defs
from analytics_ingestion.registry import default_registry
from tests.source_environment import SNOWFLAKE_KEY, SOURCES, write_environment
from tests.test_kit import SNOWFLAKE, ducklake
from tests.test_motherduck_target import motherduck

ZONE = "America/Denver"
# The infrastructure diagnostic is no source's load.
DIAGNOSTIC = "scaffold_check"
# The jobs that sources declare beside their loads (``SourceDeclaration.jobs``).
SOURCE_JOBS = {
    job.name
    for declaration in default_registry().declarations.values()
    for job in declaration.jobs
}
# Jobs that write nothing: the diagnostic, the look at a raw dataset, and what
# sources offer beside their loads.
# A history trim, a history adoption or a confirmed emptying names its source's
# resource when launched, not in its definition.
NOT_LOADS = {
    DIAGNOSTIC,
    *SOURCE_JOBS,
    "raw_look",
    "source_history_adopt",
    "source_history_trim",
    "source_table_empty",
}
# Lookup and removal jobs exist even when a source isn't enabled.
ALWAYS = {*SOURCE_JOBS, "source_table_drop"}
# Jobs each of whose runs takes its source's exclusive-resource tag.
PER_RUN_RESOURCE = {"raw_upgrade", "source_table_drop"}


def load(
    monkeypatch: pytest.MonkeyPatch, root: Path, unlisted: tuple[str, ...] = ()
) -> dg.Definitions:
    env = write_environment(monkeypatch, root, zone=ZONE, unlisted=unlisted)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    return defs()


def names(loaded: dg.Definitions) -> set[str]:
    """Every job, schedule, sensor and asset the definitions register."""
    registered = {job.name for job in loaded.jobs or []}
    registered |= {schedule.name for schedule in loaded.schedules or []}
    registered |= {sensor.name for sensor in loaded.sensors or []}
    for asset in loaded.assets or []:
        if isinstance(asset, dg.AssetsDefinition):
            registered |= {"/".join(key.path) for key in asset.keys}
    return registered


def test_refreshes_start_stopped_in_the_reporting_zone_and_loads_are_exclusive(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    loaded = load(monkeypatch, tmp_path)

    registered = list(loaded.schedules or [])
    schedules = {s.name: s for s in registered if isinstance(s, dg.ScheduleDefinition)}
    assert len(schedules) == len(registered) > 0
    # Only an audit schedule starts on: it follows its refresh (ADR 0088).
    assert {n: s.default_status for n, s in schedules.items()} == {
        n: dg.DefaultScheduleStatus.RUNNING
        if s.tags["analytics/schedule-role"].endswith("_audit")
        else dg.DefaultScheduleStatus.STOPPED
        for n, s in schedules.items()
    }
    assert {n: s.execution_timezone for n, s in schedules.items()} == dict.fromkeys(
        schedules, ZONE
    )
    loads = [job for job in loaded.jobs or [] if job.name not in NOT_LOADS]
    assert loads
    assert {
        job.name
        for job in loads
        if "analytics/exclusive-resource" not in (job.tags or {})
    } == PER_RUN_RESOURCE
    # Every load queues in the work lane, which leaves a place for a check.
    assert {(job.tags or {}).get("analytics/run-lane") for job in loads} == {"work"}
    # Sources that draw on the same upstream quota must take turns.
    admin_jobs = {
        "shopify_customers_load",
        "shopify_discounts_load",
        "shopify_inventory_load",
        "shopify_orders_load",
        "shopify_products_load",
    }
    shopifyql_jobs = {
        "shopify_costs_load",
        "shopify_gift_cards_load",
        "shopify_inventory_history_load",
        "shopify_landing_pages_load",
        "shopify_sessions_load",
        "shopify_store_credit_summaries_load",
        "shopify_store_credit_transactions_load",
        "shopify_subscriptions_load",
    }
    meta_ads_jobs = {
        "meta_ads_breakdowns_load",
        "meta_ads_hourly_load",
        "meta_ads_insights_load",
        "meta_ads_objects_load",
    }
    assert {
        job.name: budget
        for job in loads
        if (budget := (job.tags or {}).get("analytics/api-budget")) is not None
    } == {
        **dict.fromkeys(admin_jobs, "shopify-admin"),
        **dict.fromkeys(shopifyql_jobs, "shopifyql"),
        **dict.fromkeys(meta_ads_jobs, "meta-ads"),
    }


@pytest.mark.parametrize(
    ("warehouse", "environment"),
    [
        ("snowflake", "local"),
        ("snowflake", "production"),
        ("motherduck", "production"),
        ("ducklake", "production"),
    ],
)
def test_exactly_the_jobs_that_write_raw_assets_carry_both_load_tags(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, warehouse: str, environment: str
) -> None:
    """Dipper and ``raw_look`` tell a load by its role; the dbt build sensor and
    schedule dependencies tell it by the raw-data tag (ADR 0101). A load missing
    either would be hidden from one side, and nothing else would fail.

    The client has every source, a pipe, and lake backup and moves on. The one
    exception is Dagster's own asset job, which takes no tags: the sensor counts
    it by name."""
    body = f"sources: {json.dumps(SOURCES)}\npipes:\n  helpdesk:\n"
    key = tmp_path / "key.pem"
    _ = key.write_text(SNOWFLAKE_KEY)
    env = {
        **ducklake(tmp_path),
        **motherduck(tmp_path),
        **SNOWFLAKE,
        "SNOWFLAKE_PRIVATE_KEY_PATH": str(key),
        **write_environment(monkeypatch, tmp_path, body),
        "ANALYTICS_ENVIRONMENT": environment,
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
        config.read_text().replace("warehouse: snowflake", f"warehouse: {warehouse}")
    )

    jobs = {job.name: job for job in defs().get_repository_def().get_all_jobs()}
    asset_job = jobs.pop(IMPLICIT_ASSET_JOB_NAME)
    writes = {name for name, job in jobs.items() if job.asset_layer.selected_asset_keys}
    roles = {name for name, job in jobs.items() if job.tags.get(JOB_ROLE) == "load"}
    # Schedule dependencies read the tag off the job. The sensor reads it off the
    # run, a history load's runs included. Dagster can hold the two apart.
    raw = {n for n, job in jobs.items() if LOADS_RAW.items() <= job.tags.items()}
    runs = {n for n, job in jobs.items() if LOADS_RAW.items() <= job.run_tags.items()}

    assert {"pipe_helpdesk_load", "shopify_orders_load"} <= writes
    assert any(jobs[name].partitions_def is not None for name in writes)
    assert ("lake_backup" in jobs) == (warehouse == "ducklake")
    assert roles == writes
    assert raw == writes
    assert runs == writes
    assert not {JOB_ROLE, *LOADS_RAW} & {*asset_job.tags, *asset_job.run_tags}


def test_every_source_has_a_lane_and_registers_a_schedule(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    schedules = [
        s
        for s in load(monkeypatch, tmp_path).schedules or []
        if isinstance(s, dg.ScheduleDefinition)
    ]

    def scheduling(source: str) -> set[str]:
        return {s.name for s in schedules if source in s.name or source in s.job_name}

    assert set(SOURCES) == set(LANES)
    assert {source for source in LANES if not scheduling(source)} == set()


@pytest.mark.parametrize("source", list(SOURCES))
def test_a_source_not_listed_registers_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, source: str
) -> None:
    # A job for shopify_inventory_history isn't a job for shopify_inventory.
    prefix = f"{source}_"
    longer = tuple(f"{other}_" for other in SOURCES if other.startswith(prefix))

    def own(name: str) -> bool:
        if name in ALWAYS:
            return False
        if name.startswith("raw/"):
            # A table name like Extensiv's order_billing doesn't identify its source.
            return name.startswith(f"raw/{source}/")
        return name.startswith(prefix) and not name.startswith(longer)

    listed = names(load(monkeypatch, tmp_path))
    unlisted = names(load(monkeypatch, tmp_path, (source,)))

    assert {name for name in listed if own(name)}
    assert {name for name in unlisted if own(name)} == set()
