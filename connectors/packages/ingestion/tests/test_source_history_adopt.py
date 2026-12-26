"""Days copied into a source's raw tables count as loaded once a person
confirms them (ADR 0110)."""

import shutil
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import dagster as dg
import dlt
import duckdb
import pytest
from dlt.common.schema.typing import TTableSchemaColumns
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.defs.source_history_adopt import OP_NAME, job
from analytics_ingestion.defs.sources import build_definitions
from analytics_ingestion.fairing.source import FAIRING
from analytics_ingestion.kit.adopt import check
from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.schema import column
from analytics_ingestion.kit.tables import Table
from analytics_ingestion.kit.windowed import load
from tests.client_files import client
from tests.conftest import ThrottledAdapter
from tests.source_environment import write_settings
from tests.test_fairing import FakeFairing, response
from tests.test_kit_coverage import duckdb as duckdb_pipeline

TODAY = datetime.now(UTC).date()
FIRST, LAST = TODAY - timedelta(days=5), TODAY - timedelta(days=1)
QUIET = TODAY - timedelta(days=3)
KEY = dg.AssetKey(["raw", "fairing", "responses"])
CLIENT = f"""\
    sources:
      fairing:
        history_start: {FIRST}
    """


def noon(day: date) -> str:
    return f"{day}T12:00:00Z"


@pytest.fixture
def copy(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, monkeypatch: pytest.MonkeyPatch
) -> FakeFairing:
    """Raw tables that hold every day but one, and no record of a load: dlt's
    state folder is gone, as it is for tables copied from another pipeline."""
    env = write_settings(tmp_path)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    _ = client(monkeypatch, tmp_path, CLIENT)
    days = [FIRST + timedelta(days=n) for n in range(5)]
    found = [response(str(day), noon(day)) for day in days if day != QUIET]
    fairing = FakeFairing(found).install(throttled_adapter)
    window = (datetime.combine(FIRST, datetime.min.time(), UTC), datetime.now(UTC))
    _ = load(FAIRING, env, window)
    shutil.rmtree(target(env, "fairing").root / "fairing")
    fairing.asked.clear()
    return fairing


@pytest.fixture
def instance() -> Iterator[dg.DagsterInstance]:
    with dg.instance_for_test() as opened:
        yield opened


def warehouse(root: Path, sql: str) -> None:
    [path] = root.rglob("*.duckdb")
    with duckdb.connect(str(path)) as db:
        _ = db.execute(sql)


def start(
    instance: dg.DagsterInstance, mode: str, **settings: str
) -> dg.ExecuteInProcessResult:
    asked = {"source": "fairing", "first_day": str(FIRST), "last_day": str(LAST)}
    config = {**asked, "mode": mode, **settings}
    return job.execute_in_process(
        instance=instance,
        run_config={"ops": {OP_NAME: {"config": config}}},
        raise_on_error=False,
    )


def adopt(instance: dg.DagsterInstance, **settings: str) -> dg.ExecuteInProcessResult:
    preview = start(instance, "preview", **settings)
    assert preview.success
    return start(instance, "apply", preview_run_id=preview.run_id, **settings)


def facts(result: dg.ExecuteInProcessResult) -> dict[str, object]:
    [event] = [e for e in result.all_events if e.is_successful_output]
    metadata = event.step_output_data.metadata
    return {name: value.value for name, value in metadata.items()}


def problem(result: dg.ExecuteInProcessResult) -> str:
    [event] = [e for e in result.all_events if e.is_step_failure]
    failure = event.step_failure_data.user_failure_data
    assert failure is not None
    return failure.description or ""


def refresh(
    root: Path, monkeypatch: pytest.MonkeyPatch, instance: dg.DagsterInstance
) -> dg.ExecuteInProcessResult:
    config = client(monkeypatch, root, CLIENT)
    found = build_definitions(config, write_settings(root), sources=["fairing"])
    return found.resolve_job_def("fairing_load").execute_in_process(
        instance=instance, raise_on_error=False
    )


def test_a_preview_reports_the_copy_and_records_nothing(
    copy: FakeFairing, instance: dg.DagsterInstance
) -> None:
    found = facts(start(instance, "preview"))

    assert found["rows"] == {"responses": 4}
    assert found["empty_days"] == {"responses": [str(QUIET)]}
    assert (found["days"], found["recorded"]) == (5, {})
    assert found["absent_tables"] == []
    assert not instance.get_materialized_partitions(KEY)
    assert not copy.asked


def test_the_next_load_goes_on_from_the_adopted_days(
    copy: FakeFairing,
    instance: dg.DagsterInstance,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    refused = refresh(tmp_path, monkeypatch, instance)
    assert not refused.success

    assert facts(adopt(instance))["recorded"] == {"responses": 5}
    copy.asked.clear()
    copy.responses.append(response("new", datetime.now(UTC).isoformat()))
    assert refresh(tmp_path, monkeypatch, instance).success

    first = copy.asked[0].url or ""
    assert f"updated_at_min={LAST - timedelta(days=1)}" in first
    [path] = tmp_path.rglob("*.duckdb")
    with duckdb.connect(str(path), read_only=True) as db:
        held = db.execute(
            "select count(*), count(distinct id) from raw_fairing.responses"
        ).fetchall()
    assert held == [(5, 5)]


@pytest.mark.usefixtures("copy")
def test_a_day_left_out_stays_for_a_later_load(instance: dg.DagsterInstance) -> None:
    _ = adopt(instance, leave_out=str(QUIET))

    recorded = instance.get_materialized_partitions(KEY)
    assert str(QUIET) not in recorded
    assert len(recorded) == 4


@pytest.mark.usefixtures("copy")
def test_a_day_already_recorded_keeps_its_own_record(
    instance: dg.DagsterInstance,
) -> None:
    _ = adopt(instance)

    assert facts(adopt(instance))["recorded"] == {"responses": 0}


@pytest.mark.usefixtures("copy")
@pytest.mark.parametrize(
    ("change", "says"),
    [
        (
            (
                "insert into raw_fairing.responses "
                "select * from raw_fairing.responses limit 1"
            ),
            "responses repeats 1 values of id",
        ),
        (
            (
                "alter table raw_fairing.responses alter id drop not null; "
                "update raw_fairing.responses set id = null "
                "where id = (select min(id) from raw_fairing.responses)"
            ),
            "responses has 1 rows without id",
        ),
        (
            "alter table raw_fairing.responses drop column email",
            "responses lacks email",
        ),
        (
            (
                "alter table raw_fairing.responses alter other type boolean "
                "using other = 'true'"
            ),
            "other is bool, not text",
        ),
        ("drop table raw_fairing.responses", "responses is not in raw_fairing"),
    ],
)
def test_a_copy_a_load_cannot_continue_from_is_refused(
    instance: dg.DagsterInstance,
    tmp_path: Path,
    change: str,
    says: str,
) -> None:
    warehouse(tmp_path, change)

    assert says in problem(start(instance, "preview"))


@pytest.mark.usefixtures("copy")
@pytest.mark.parametrize(
    ("settings", "says"),
    [
        ({"last_day": str(TODAY)}, "must be a day that has ended"),
        ({"first_day": str(FIRST - timedelta(days=1))}, "its history_start"),
        ({"leave_out": str(TODAY)}, "outside first_day to last_day"),
        ({"tables": "responses, questions"}, "loads no table named questions by day"),
        ({"source": "gorgias"}, "turns on no source named 'gorgias'"),
    ],
)
def test_days_or_tables_that_cannot_be_adopted_are_refused(
    instance: dg.DagsterInstance,
    settings: dict[str, str],
    says: str,
) -> None:
    assert says in problem(start(instance, "preview", **settings))


@pytest.mark.usefixtures("copy")
def test_an_apply_needs_the_preview_of_the_same_days_and_rows(
    instance: dg.DagsterInstance, tmp_path: Path
) -> None:
    preview = start(instance, "preview").run_id
    other = start(instance, "apply", preview_run_id=preview, leave_out=str(QUIET))
    assert "does not match" in problem(other)

    warehouse(
        tmp_path,
        "delete from raw_fairing.responses "
        "where id = (select min(id) from raw_fairing.responses)",
    )
    changed = start(instance, "apply", preview_run_id=preview)
    assert "row counts changed" in problem(changed)
    assert not instance.get_materialized_partitions(KEY)


CHILD: TTableSchemaColumns = {"sku": column("sku", "text", nullable=True)}
ORDERS = Table(
    "orders",
    ("id",),
    "updated_at",
    "Orders.",
    nested={"orders__lines": [("sku", "text")], "orders__notes": [("text", "text")]},
)


def nested_copy(root: Path) -> Pipeline:
    """Orders with their lines, and no notes, as another pipeline merges them."""
    pipeline = duckdb_pipeline(root)
    rows = [
        {"id": n, "updated_at": noon(LAST), "lines": [{"sku": "s"}]} for n in (1, 2)
    ]
    _ = pipeline.run(
        dlt.resource(rows, name="orders", primary_key="id", write_disposition="merge")
    )
    return pipeline


@pytest.mark.parametrize(
    ("change", "problems"),
    [
        ("select 1", []),
        (
            "delete from raw.orders where id = 1",
            ["orders__lines has 1 rows without a row in orders"],
        ),
    ],
)
def test_nested_rows_need_their_parent_and_missing_tables_are_named(
    tmp_path: Path, change: str, problems: list[str]
) -> None:
    pipeline = nested_copy(tmp_path)
    with pipeline.sql_client() as opened:
        _ = opened.execute_sql(change)

    found = check(
        (pipeline.destination, "raw"),
        [ORDERS],
        {"orders__lines": CHILD},
        ([str(LAST)], ZoneInfo("UTC")),
    )

    assert found.problems == problems
    assert found.absent == ["orders__notes"]
    assert found.rows["orders__lines"] == 2
