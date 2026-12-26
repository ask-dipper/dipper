"""One real BigQuery dialect query against fake responses, loaded into DuckDB."""

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config import Refresh, SqlFilter, SqlSnapshot
from dlt.common.pipeline import LoadInfo
from dlt.pipeline.exceptions import PipelineStepFailed
from dlt.pipeline.pipeline import Pipeline
from google.auth.credentials import AnonymousCredentials
from google.cloud import bigquery
from google.oauth2 import service_account

from analytics_ingestion.kit import coverage, partitioned, sql, windowed
from analytics_ingestion.kit.capture import CaptureMismatch, verify_capture
from analytics_ingestion.kit.writes import Writes
from tests.bigquery_fakes import CONNECTION, environment, goodday, raw_file
from tests.duckdb_reads import raw_rows
from tests.test_scheduled_captures import JOB, scheduled

END = datetime(2026, 4, 1, tzinfo=UTC)
WINDOW = (END - timedelta(days=1), END)


@dataclass
class Result:
    size: str | None = "2"
    rows: tuple[int, ...] = (1, 2)
    queries: int = 0

    def query(self, data: dict[str, object]) -> dict[str, object]:
        self.queries += 1
        query = str(data["query"])
        assert "WHERE" in query and "kind" not in query.split("WHERE")[0]
        return {
            "jobComplete": True,
            **({"totalRows": self.size} if self.size is not None else {}),
            "schema": {"fields": [{"name": "id", "type": "INTEGER"}]},
            "rows": [{"f": [{"v": str(value)}]} for value in self.rows],
        }


@pytest.fixture
def result(monkeypatch: pytest.MonkeyPatch) -> Result:
    response = Result()

    def credentials(*_: object, **__: object) -> AnonymousCredentials:
        return AnonymousCredentials()

    def table(
        _client: bigquery.Client, ref: bigquery.TableReference, **_: object
    ) -> bigquery.Table:
        return bigquery.Table(
            ref,
            schema=[
                bigquery.SchemaField("id", "INTEGER"),
                bigquery.SchemaField("kind", "STRING"),
            ],
        )

    def api(
        _client: bigquery.Client, *, data: dict[str, object], **_: object
    ) -> dict[str, object]:
        return response.query(data)

    monkeypatch.setattr(
        service_account.Credentials, "from_service_account_info", credentials
    )
    monkeypatch.setattr(bigquery.Client, "get_table", table)
    monkeypatch.setattr(bigquery.Client, "_call_api", api)
    monkeypatch.setattr(sql, "CHUNK_SIZE", 1)
    return response


def _source() -> windowed.WindowedSource:
    spec = SqlSnapshot(
        keep_history=True,
        columns=("id",),
        row_filter=SqlFilter("kind", "a"),
        verify_snapshot_size=True,
    )
    return goodday(replace(CONNECTION, tables={"events": spec}))


@pytest.mark.parametrize("size", [None, "0", "1", "3"])
def test_incomplete_first_capture_is_not_committed(
    result: Result, tmp_path: Path, size: str | None
) -> None:
    result.size = size
    with pytest.raises(PipelineStepFailed, match="snapshot size"):
        _ = windowed.load(_source(), environment(tmp_path), WINDOW)
    assert result.queries == 1
    pipeline = windowed.pipeline(_source().name, environment(tmp_path))
    assert not pipeline.has_pending_data
    assert not pipeline.list_completed_load_packages()
    result.size = "2"
    result.rows = (3, 4)
    _ = windowed.load(_source(), environment(tmp_path), WINDOW)
    assert result.queries == 2
    assert _rows(tmp_path) == [(END, 3), (END, 4)]


def _rows(root: Path) -> list[tuple[object, ...]]:
    return raw_rows(
        raw_file(root),
        "select _snapshot_at, id from raw_bigquery_goodday.events order by 1, 2",
    )


def test_failed_replay_keeps_prior_rows(result: Result, tmp_path: Path) -> None:
    source, env = _source(), environment(tmp_path)
    _ = windowed.load(source, env, WINDOW)
    for result.size, result.rows in [("0", ()), ("2", (3,)), ("1", (3, 4))]:
        with pytest.raises(PipelineStepFailed, match="snapshot size"):
            _ = windowed.load(source, env, WINDOW)
        assert _rows(tmp_path) == [(END, 1), (END, 2)]
    result.size = "2"
    _ = windowed.load(source, env, WINDOW)
    assert _rows(tmp_path) == [(END, 3), (END, 4)]
    assert result.queries == 5


def test_only_selected_guarded_tables_need_evidence(
    result: Result, tmp_path: Path
) -> None:
    selected = SqlSnapshot(True, columns=("id",), row_filter=SqlFilter("kind", "a"))
    tables = {"events": replace(selected, verify_snapshot_size=True), "notes": selected}
    source = goodday(replace(CONNECTION, tables=tables))
    result.size = None
    report = windowed.load(source, environment(tmp_path), WINDOW, ["notes"])
    assert report["notes_rows"] == 2
    assert result.queries == 1


@pytest.fixture
def tick(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[dg.JobDefinition, list[datetime]]:
    for name, value in environment(tmp_path).items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=2))
    plan = partitioned.Plan(None, JOB, Refresh("daily"))
    job = partitioned.capture_by_day("UTC", _source(), plan).resolve_job_def(JOB)
    assert job.tags["dagster/retry_on_asset_or_op_failure"] == "false"
    published: list[datetime] = []

    def publish(_pipeline: object, _name: str, claim: datetime) -> None:
        published.append(claim)

    monkeypatch.setattr(coverage, "publish", publish)
    return job, published


@pytest.mark.parametrize(
    "change",
    [
        (
            "update raw_bigquery_goodday.events "
            "set _snapshot_at = '2026-01-01' where id = 1"
        ),
        "update raw_bigquery_goodday.events set _dlt_load_id = 'earlier' where id = 1",
        "drop table raw_bigquery_goodday.events",
        "alter table raw_bigquery_goodday.events drop column _snapshot_at",
        "alter table raw_bigquery_goodday.events drop column _dlt_load_id",
    ],
)
def test_damaged_capture_stops_without_retry(
    result: Result,
    tick: tuple[dg.JobDefinition, list[datetime]],
    monkeypatch: pytest.MonkeyPatch,
    change: str,
) -> None:
    job, published = tick
    write = Writes.run

    def damage_once(writes: Writes, data: object) -> LoadInfo:
        info = write(writes, data)
        if result.queries == 1:
            with writes.pipeline.sql_client() as client:
                _ = client.execute_sql(change)
        return info

    monkeypatch.setattr(Writes, "run", damage_once)
    with dg.instance_for_test() as instance:
        run = job.execute_in_process(
            instance=instance, tags=scheduled(END), raise_on_error=False
        )
    assert not run.success
    assert result.queries == 1
    assert not published and not run.get_asset_materialization_events()
    [event] = [e for e in run.all_events if e.is_step_failure]
    failure = event.step_failure_data.user_failure_data
    assert failure and "repair" in (failure.description or "")


def test_missing_package_evidence_needs_repair(tmp_path: Path) -> None:
    source = _source()
    pipeline = windowed.pipeline(source.name, environment(tmp_path))
    with pytest.raises(CaptureMismatch, match="repair"):
        verify_capture(pipeline, source.table("events"), (END, 2), [])


def test_extraction_and_transport_still_retry(
    result: Result,
    tick: tuple[dg.JobDefinition, list[datetime]],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    job, published = tick
    disconnect = False

    def disconnected(
        pipeline: Pipeline,
        table: windowed.Table,
        capture: tuple[datetime, int],
        ids: Sequence[str],
    ) -> None:
        nonlocal disconnect
        if disconnect:
            disconnect = False
            raise ConnectionError("lost connection")
        verify_capture(pipeline, table, capture, ids)

    monkeypatch.setattr(windowed, "verify_capture", disconnected)
    with dg.instance_for_test() as instance:

        def run() -> bool:
            return job.execute_in_process(
                instance=instance, tags=scheduled(END), raise_on_error=False
            ).success

        assert run()
        result.size = "3"
        assert not run()
        assert result.queries == 4
        assert published == [END]
        assert _rows(tmp_path) == [(END, 1), (END, 2)]
        result.size = "2"
        disconnect = True
        assert run()
        assert published == [END, END]
        assert result.queries == 6
