"""The job that counts a candidate key's repeats before a first load."""

import json
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path
from typing import cast

import dagster as dg
import pytest
from analytics_client_config import SqlWindowedTable
from analytics_client_config.run_tags import CHECK_LANE, STARTABLE
from sqlalchemy import event

from analytics_ingestion.bigquery.source_declaration import SOURCE as BIGQUERY
from analytics_ingestion.defs.source_jobs import build_job
from analytics_ingestion.kit.source_job import SourceJob
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.snowflake.source_declaration import SOURCE as SNOWFLAKE
from tests import bigquery_fakes as bq
from tests import snowflake_fakes as sf
from tests.client_files import write_client
from tests.test_sql_grain import FULL, SHORT, A, B

SECRET = "tracking-1Z999"


class Stand:
    """One adapter's stand-in database, listed in client.yaml, and every
    statement sent to it."""

    def __init__(
        self, adapter: str, root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        self.root = root
        table = {"shipments": SqlWindowedTable("updated_at", FULL)}
        if adapter == "bigquery":
            self.fake: bq.FakeBigQuery | sf.FakeSnowflake = bq.FakeBigQuery(root)
            self.source: WindowedSource = bq.goodday(
                replace(bq.CONNECTION, tables=table)
            )
            self.connection = "goodday"
            listed = {
                "project": "source-project",
                "dataset": "merchant_fixture",
                "billing_project": "billing-project",
                "location": "US",
            }
            env = bq.environment(root)
            [self.job] = BIGQUERY.jobs
        else:
            self.fake = sf.FakeSnowflake(root)
            self.source = sf.heap(replace(sf.CONNECTION, tables=table))
            self.connection = "heap"
            listed = {
                "database": "HEAP_SHARE",
                "schema": "main",
                "warehouse": "LOADING",
            }
            env = sf.environment(root)
            [self.job] = SNOWFLAKE.jobs
        _ = self.fake.install(monkeypatch)
        # Another table: the one to check is not listed yet.
        block = {**listed, "history_start": "2026-01-01", "tables": {"users": None}}
        body = json.dumps({adapter: {self.connection: block}})
        config = write_client(monkeypatch, root, f"sources: {body}\n")
        self.env = {**env, "ANALYTICS_CLIENT_CONFIG": str(config)}
        self.fake.run(
            "create table shipments (order_id integer, line_id integer, "
            "shipment_id text, amount numeric(20,2), updated_at timestamp)"
        )
        self.sent: list[str] = []
        event.listen(self.fake.engine, "before_cursor_execute", self._sent)

    def _sent(self, *executed: object) -> None:
        self.sent.append(str(executed[2]))

    def insert(self, *rows: str) -> None:
        self.fake.run("insert into shipments values " + ", ".join(rows))

    def grouped(self) -> list[str]:
        return [query for query in self.sent if "GROUP BY" in query.upper()]

    def settings(self, key: tuple[str, ...] = FULL, **changed: str) -> dict[str, str]:
        return {
            "connection": self.connection,
            "table": "shipments",
            "primary_key": ", ".join(key),
            "window_column": "updated_at",
            "first_day": "2026-01-01",
            "last_day": "2026-01-01",
            **changed,
        }

    def counts(self, key: tuple[str, ...] = FULL, **changed: str) -> tuple[int, ...]:
        found = self.job.run(self.env, self.settings(key, **changed))
        assert tuple(found) == self.job.reports
        return _numbers(found)


def _numbers(found: Mapping[str, object]) -> tuple[int, ...]:
    """Rows, rows with a null in the key, groups, excess rows, colliding groups."""
    names = ("input_rows", "null_key_rows", "groups", "excess_rows", "colliding_groups")
    return tuple(int(str(found[name])) for name in names)


@pytest.fixture(params=["bigquery", "snowflake"])
def stand(
    request: pytest.FixtureRequest, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Stand:
    return Stand(cast(str, request.param), tmp_path, monkeypatch)


def test_check_counts_only_the_listed_snapshot_selection(stand: Stand) -> None:
    config = stand.root / "client.yaml"
    table = {
        "columns": ["order_id", "line_id"],
        "row_filter": {"column": "shipment_id", "equals": "A"},
    }
    _ = config.write_text(
        config.read_text().replace('"users": null', '"shipments": ' + json.dumps(table))
    )
    stand.insert(A, A, B)
    assert stand.counts(SHORT) == (2, 0, 1, 1, 1)
    with pytest.raises(ValueError, match="not selected"):
        _ = stand.counts(FULL)


@pytest.mark.parametrize(
    ("changed", "problem"),
    [
        ({"connection": "nope"}, "lists no connection 'nope'"),
        ({"table": "missing"}, "There is no table .*missing the connection can read"),
        ({"table": "shipments; drop table x"}, "table: .* is not a name"),
        ({"primary_key": ""}, "primary_key: '' is not a name"),
        ({"primary_key": "order_id,"}, "primary_key: '' is not a name"),
        ({"primary_key": "order_id, order_id"}, "names a column twice"),
        ({"primary_key": "order"}, "has no column order$"),
        ({"window_column": "seen_at"}, "has no column seen_at"),
        ({"window_column": "amount"}, "must be a date or timestamp"),
        ({"first_day": "20260101"}, "first_day: '20260101' is not a YYYY-MM-DD day"),
        ({"first_day": "2026-01-02"}, "last_day 2026-01-01 is before first_day"),
    ],
)
def test_a_question_it_cannot_ask_is_refused(
    stand: Stand, changed: dict[str, str], problem: str
) -> None:
    with pytest.raises(ValueError, match=problem):
        _ = stand.counts(FULL, **changed)
    assert stand.grouped() == []


def _run(declared: SourceJob, settings: dict[str, str]) -> dg.ExecuteInProcessResult:
    return build_job(declared).execute_in_process(
        run_config={"ops": {declared.step: {"config": settings}}}
    )


def test_the_job_reports_counts_and_no_value_of_a_row(
    stand: Stand, monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    for name, value in stand.env.items():
        monkeypatch.setenv(name, value)
    stand.insert(*[A.replace("'A'", f"'{SECRET}'")] * 2)

    result = _run(stand.job, stand.settings())

    assert result.success
    [output] = [event for event in result.all_events if event.is_successful_output]
    metadata = output.step_output_data.metadata
    assert set(metadata) == set(stand.job.reports)
    values = {name: value.value for name, value in metadata.items()}
    assert _numbers(values) == (2, 0, 1, 1, 1)
    said = "".join([*map(str, result.all_events), *capfd.readouterr(), str(values)])
    assert SECRET not in said
    tags = build_job(stand.job).tags
    assert (STARTABLE | CHECK_LANE).items() <= tags.items()
