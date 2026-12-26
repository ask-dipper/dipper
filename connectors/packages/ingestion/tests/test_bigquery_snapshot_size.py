"""One real BigQuery dialect query against fake responses, loaded into DuckDB."""

from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config import Refresh, SqlFilter, SqlSnapshot
from dlt.common.pipeline import LoadInfo
from dlt.pipeline.exceptions import PipelineStepFailed
from google.auth.credentials import AnonymousCredentials
from google.cloud import bigquery
from google.oauth2 import service_account

from analytics_ingestion.kit import coverage, partitioned, sql, windowed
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


def test_only_a_proven_package_can_publish_a_tick(
    result: Result, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name, value in environment(tmp_path).items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=0))
    plan = partitioned.Plan(None, JOB, Refresh("daily"))
    job = partitioned.capture_by_day("UTC", _source(), plan).resolve_job_def(JOB)
    published: list[datetime] = []

    def publish(_pipeline: object, _name: str, claim: datetime) -> None:
        published.append(claim)

    monkeypatch.setattr(coverage, "publish", publish)
    with dg.instance_for_test() as instance:

        def run() -> bool:
            return job.execute_in_process(
                instance=instance, tags=scheduled(END), raise_on_error=False
            ).success

        assert run()
        result.size = "3"
        assert not run()
        assert _rows(tmp_path) == [(END, 1), (END, 2)]
        result.size = "2"
        write = Writes.run
        damaged: list[str] = []

        def damage(writes: Writes, data: object) -> LoadInfo:
            info = write(writes, data)
            with writes.pipeline.sql_client() as client:
                _ = client.execute_sql(
                    f"update raw_bigquery_goodday.events set {change} where id = 1"
                )
            damaged.append(change)
            return info

        with monkeypatch.context() as patch:
            patch.setattr(Writes, "run", damage)
            for change in ["_dlt_load_id = 'earlier'", "_snapshot_at = '2026-01-01'"]:
                assert not run()
                assert damaged[-1] == change
                assert published == [END]
        assert run()
        assert published == [END, END]
        assert result.queries == 5
