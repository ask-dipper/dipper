"""Retained SQL readings use the scheduled instant, not time spent in the queue."""

from dataclasses import replace
from datetime import UTC, date, datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

import dagster as dg
import pytest
from analytics_client_config import Refresh, SqlSnapshot
from dagster._core.storage.tags import (
    BACKFILL_ID_TAG,
    PARENT_RUN_ID_TAG,
    RETRY_NUMBER_TAG,
    ROOT_RUN_ID_TAG,
    RUN_KEY_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)
from dlt.common.pipeline import LoadInfo

from analytics_ingestion.kit import coverage, partitioned
from analytics_ingestion.kit import dagster as scheduling
from analytics_ingestion.kit.partitioned import Plan, capture_by_day
from analytics_ingestion.kit.writes import Writes
from tests import bigquery_fakes as bq
from tests import snowflake_fakes as sf
from tests.duckdb_reads import source_rows

ZONE = "America/Los_Angeles"
FIRST = date(2026, 1, 1)
MIDNIGHT = datetime.combine(FIRST, time(), ZoneInfo(ZONE)).astimezone(UTC)
JOB = "store_balances_load"
SCHEDULE = "store_balances_refresh_schedule"


def scheduled(at: datetime) -> dict[str, str]:
    return {
        SCHEDULE_NAME_TAG: SCHEDULE,
        SCHEDULED_EXECUTION_TIME_TAG: at.isoformat(),
        RUN_KEY_TAG: f"{JOB}:{at.isoformat()}",
    }


@pytest.mark.parametrize(
    "changes",
    [
        {SCHEDULE_NAME_TAG: "other_refresh_schedule"},
        {BACKFILL_ID_TAG: "old-days"},
        {RUN_KEY_TAG: "test:repair"},
        {PARENT_RUN_ID_TAG: "ancestor"},
        {
            PARENT_RUN_ID_TAG: "manual",
            ROOT_RUN_ID_TAG: "ancestor",
            RETRY_NUMBER_TAG: "1",
        },
        {SCHEDULED_EXECUTION_TIME_TAG: ""},
    ],
)
def test_only_a_real_tick_can_replace_a_capture(changes: dict[str, str]) -> None:
    now = datetime(2026, 1, 2, 8, 0, 0, 456, tzinfo=UTC)
    assert scheduling.capture_time(JOB, {**scheduled(MIDNIGHT), **changes}, now) == now


def test_a_daemon_retry_and_the_two_fall_back_hours_keep_their_own_instants() -> None:
    now = datetime(2026, 11, 1, 10, tzinfo=UTC)
    # A manual re-execution can already have joined the run group.
    retry = {PARENT_RUN_ID_TAG: "root", ROOT_RUN_ID_TAG: "root", RETRY_NUMBER_TAG: "2"}
    for hour in (8, 9):
        instant = now.replace(hour=hour)
        tags = scheduled(instant.astimezone(ZoneInfo(ZONE)))
        assert scheduling.capture_time(JOB, {**tags, **retry}, now) == instant


@pytest.mark.parametrize(
    "stamp", ["invalid", "2026-01-01T00:00:00", "2027-01-01T00:00:00Z"]
)
def test_a_bad_capture_time_cannot_write_or_advance_coverage(stamp: str) -> None:
    with pytest.raises(dg.Failure, match="capture"):
        scheduling.capture_time(
            JOB, {**scheduled(MIDNIGHT), SCHEDULED_EXECUTION_TIME_TAG: stamp}, MIDNIGHT
        )


@pytest.mark.parametrize("adapter", ["bigquery", "snowflake"])
def test_delayed_capture_retries_one_slot_and_manual_reads_stay_distinct(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, adapter: str
) -> None:
    # The first tick can coincide with history_start on a mixed connection.
    if adapter == "bigquery":
        fake: bq.FakeBigQuery | sf.FakeSnowflake = bq.FakeBigQuery(tmp_path).install(
            monkeypatch
        )
        source = bq.goodday(
            replace(bq.CONNECTION, tables={**bq.TABLES, "balances": SqlSnapshot(True)})
        )
        env = bq.environment(tmp_path)
    else:
        fake = sf.FakeSnowflake(tmp_path).install(monkeypatch)
        source = sf.heap(
            replace(
                sf.CONNECTION,
                tables={**sf.TABLES, "balances": SqlSnapshot(True, columns=("units",))},
            )
        )
        env = sf.environment(tmp_path)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    plan = Plan(FIRST, "store_load", Refresh("daily", at=time()), table_schedules={})
    definitions = capture_by_day(ZONE, source, plan)
    job = definitions.resolve_job_def(JOB)
    fake.run("create table balances (units integer)", "insert into balances values (1)")
    with dg.instance_for_test() as instance:

        def run(tags: dict[str, str]) -> str:
            result = job.execute_in_process(instance=instance, tags=tags)
            assert result.success
            return result.run_id

        root = run(scheduled(MIDNIGHT))
        retry = {
            **scheduled(MIDNIGHT),
            PARENT_RUN_ID_TAG: root,
            ROOT_RUN_ID_TAG: root,
            RETRY_NUMBER_TAG: "1",
        }
        fake.run("update balances set units = 2")
        _ = run(retry)
        fake.run("update balances set units = 3")
        before = datetime.now(UTC)
        _ = run({})
        fake.run("update balances set units = 4")
        _ = run({**scheduled(MIDNIGHT), PARENT_RUN_ID_TAG: root, ROOT_RUN_ID_TAG: root})
        after = datetime.now(UTC)
        if adapter == "bigquery":
            # No column selection or filter. An empty reply still replaces
            # the old capture, but not either of the two manual observations.
            fake.run("delete from balances")
            _ = run(retry)
    raw = "raw_" + source.name.replace(".", "_")
    rows = source_rows(
        tmp_path,
        source.name,
        f"select _snapshot_at, units from {raw}.balances order by 1",
    )
    if adapter == "snowflake":
        assert rows.pop(0) == (MIDNIGHT, 2)
    assert [row[1] for row in rows] == [3, 4]
    manual, rerun = rows[0][0], rows[1][0]
    assert isinstance(manual, datetime) and isinstance(rerun, datetime)
    assert before <= manual < rerun <= after


def test_manual_read_keeps_one_capture_after_a_failure_after_commit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = bq.FakeBigQuery(tmp_path).install(monkeypatch)
    fake.run("create table balances (units integer)", "insert into balances values (1)")
    for name, value in bq.environment(tmp_path).items():
        monkeypatch.setenv(name, value)
    source = bq.goodday(replace(bq.CONNECTION, tables={"balances": SqlSnapshot(True)}))
    plan = Plan(None, "store_load", Refresh("daily"), table_schedules={})
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=1))
    job = capture_by_day(ZONE, source, plan).resolve_job_def(JOB)
    claims: list[datetime] = []

    def publish(_pipeline: object, _name: str, claim: datetime) -> None:
        claims.append(claim)
        if len(claims) == 1:
            fake.run("update balances set units = 2")
            raise OSError("lost connection after merge")

    monkeypatch.setattr(coverage, "publish", publish)
    with dg.instance_for_test() as instance:
        manual = job.execute_in_process(instance=instance)
        assert manual.success
        assert len(claims) == 2 and claims[0] == claims[1]
        fake.run("update balances set units = 3")
        retry = {
            PARENT_RUN_ID_TAG: manual.run_id,
            ROOT_RUN_ID_TAG: manual.run_id,
            RETRY_NUMBER_TAG: "1",
        }
        assert job.execute_in_process(instance=instance, tags=retry).success

    assert source_rows(
        tmp_path,
        source.name,
        "select _snapshot_at, units from raw_bigquery_goodday.balances",
    ) == [(claims[0], 3)]


def test_a_manual_retry_replaces_the_recovered_pending_package(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = bq.FakeBigQuery(tmp_path).install(monkeypatch)
    fake.run("create table balances (units integer)", "insert into balances values (1)")
    for name, value in bq.environment(tmp_path).items():
        monkeypatch.setenv(name, value)
    source = bq.goodday(replace(bq.CONNECTION, tables={"balances": SqlSnapshot(True)}))
    plan = Plan(None, "store_load", Refresh("daily"), table_schedules={})
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=1))
    job = capture_by_day(ZONE, source, plan).resolve_job_def(JOB)
    write = Writes.run
    pending: list[str] = []

    def interrupt(writes: Writes, data: object) -> LoadInfo:
        opened = writes.pipeline
        if not pending:
            _ = opened.extract(data)
            _ = opened.normalize()
            pending.extend(opened.list_normalized_load_packages())
            assert opened.has_pending_data and pending
            fake.run("update balances set units = 8")
            raise OSError("interrupted after normalization")
        assert not opened.has_pending_data
        assert set(pending) <= set(opened.list_completed_load_packages())
        return write(writes, data)

    monkeypatch.setattr(Writes, "run", interrupt)
    with dg.instance_for_test() as instance:
        assert job.execute_in_process(instance=instance).success
    assert source_rows(
        tmp_path, source.name, "select units from raw_bigquery_goodday.balances"
    ) == [(8,)]


def test_a_delayed_capture_reports_when_the_data_was_actually_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = bq.FakeBigQuery(tmp_path).install(monkeypatch)
    fake.run("create table balances (units integer)", "insert into balances values (7)")
    for name, value in bq.environment(tmp_path).items():
        monkeypatch.setenv(name, value)
    source = bq.goodday(replace(bq.CONNECTION, tables={"balances": SqlSnapshot(True)}))
    plan = Plan(None, "store_load", Refresh("daily"), table_schedules={})
    job = capture_by_day(ZONE, source, plan).resolve_job_def(JOB)
    before = datetime.now(UTC)
    with dg.instance_for_test() as instance:
        result = job.execute_in_process(instance=instance, tags=scheduled(MIDNIGHT))
        [event] = result.get_asset_materialization_events()
        record = event.materialization
        assert record.metadata["window_end"].value == MIDNIGHT.isoformat()
        observed = datetime.fromisoformat(str(record.metadata["read_started_at"].value))
        assert before <= observed <= datetime.now(UTC)
