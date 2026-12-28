"""Days copied into a source's raw tables count as loaded once a person
confirms them (ADR 0115)."""

import shutil
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

import dagster as dg
import dlt
import duckdb
import pytest
from dlt.common.schema.typing import TTableSchemaColumns

from analytics_ingestion.defs import source_history_adopt as module
from analytics_ingestion.defs.sources import build_definitions
from analytics_ingestion.fairing.source import FAIRING
from analytics_ingestion.kit.adopt import Checked, check
from analytics_ingestion.kit.runtime import target
from analytics_ingestion.kit.schema import column
from analytics_ingestion.kit.tables import Table
from analytics_ingestion.kit.windowed import load
from tests.client_files import client
from tests.conftest import ThrottledAdapter
from tests.dagster_runs import report
from tests.history_adopt import problem, run_adoption, warehouse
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


def start(
    instance: dg.DagsterInstance, mode: str, **settings: str
) -> dg.ExecuteInProcessResult:
    asked = {"source": "fairing", "first_day": str(FIRST), "last_day": str(LAST)}
    return run_adoption(instance, mode, {**asked, **settings})


def adopt(instance: dg.DagsterInstance, **settings: str) -> dg.ExecuteInProcessResult:
    preview = start(instance, "preview", **settings)
    assert preview.success
    return start(instance, "apply", preview_run_id=preview.run_id, **settings)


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
    found = report(start(instance, "preview"))

    assert found["rows"] == {"responses": 4}
    assert found["rows:responses"] == 4
    assert found["empty_days:responses"] == str(QUIET)
    assert (found["days"], found["absent_tables"]) == (5, "")
    assert not {"unchecked:responses", "recorded:responses"} & set(found)
    assert not instance.get_materialized_partitions(KEY)
    assert not copy.asked


def test_adoption_batches_the_days_without_filling_a_gap(
    copy: FakeFairing, instance: dg.DagsterInstance
) -> None:
    storage = instance.event_log_storage
    with patch.object(
        storage, "store_event_batch", wraps=storage.store_event_batch
    ) as store:
        result = adopt(instance, leave_out=str(QUIET))
    assert report(result)["recorded:responses"] == 4
    assert instance.get_materialized_partitions(KEY) == {
        str(FIRST + timedelta(days=n)) for n in (0, 1, 3, 4)
    }
    store.assert_called_once()
    assert not copy.asked


def test_the_next_load_goes_on_from_the_adopted_days(
    copy: FakeFairing,
    instance: dg.DagsterInstance,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    refused = refresh(tmp_path, monkeypatch, instance)
    assert not refused.success

    assert report(adopt(instance))["recorded:responses"] == 5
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
def test_empty_days_in_a_row_are_reported_as_one_span(
    instance: dg.DagsterInstance, tmp_path: Path
) -> None:
    warehouse(
        tmp_path,
        "delete from raw_fairing.responses "
        f"where cast(updated_at as date) between '{QUIET}' and '{LAST}'",
    )
    found = report(start(instance, "preview"))

    assert found["empty_day_count:responses"] == 3
    assert found["empty_days:responses"] == f"{QUIET} to {LAST}"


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

    assert report(adopt(instance))["recorded:responses"] == 0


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
    assert "Nothing was recorded" in problem(other)

    warehouse(
        tmp_path,
        "delete from raw_fairing.responses "
        "where id = (select min(id) from raw_fairing.responses)",
    )
    changed = start(instance, "apply", preview_run_id=preview)
    assert "row counts changed" in problem(changed)
    assert "Nothing was recorded" in problem(changed)
    assert not instance.get_materialized_partitions(KEY)


@pytest.mark.usefixtures("copy")
def test_an_apply_refuses_other_empty_days_at_the_same_row_counts(
    instance: dg.DagsterInstance, tmp_path: Path
) -> None:
    preview = start(instance, "preview").run_id
    warehouse(
        tmp_path,
        "update raw_fairing.responses set updated_at = updated_at + interval 2 day "
        f"where cast(updated_at as date) = '{FIRST}'",
    )

    changed = problem(start(instance, "apply", preview_run_id=preview))

    assert changed.startswith("Nothing was recorded")
    assert "empty days changed" in changed
    assert not instance.get_materialized_partitions(KEY)


@pytest.mark.usefixtures("copy")
def test_an_apply_refuses_days_the_preview_could_still_check(
    instance: dg.DagsterInstance, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def undeclared(_source: str) -> dict[str, TTableSchemaColumns]:
        return {}

    monkeypatch.setattr(module, "declared", undeclared)
    preview = start(instance, "preview").run_id
    text = "alter table raw_fairing.responses alter updated_at type varchar"
    warehouse(tmp_path, text)

    changed = problem(start(instance, "apply", preview_run_id=preview))

    assert changed.startswith("Nothing was recorded")
    assert "unchecked columns or days changed" in changed
    assert not instance.get_materialized_partitions(KEY)


DECLARED: dict[str, TTableSchemaColumns] = {
    "orders": {
        "id": column("id", "bigint", nullable=False),
        "total": column("total", "decimal", nullable=True),
        "updated_at": column("updated_at", "timestamp", nullable=True),
    },
    "orders__lines": {"sku": column("sku", "text", nullable=True)},
}
ORDERS = Table(
    "orders",
    ("id",),
    "updated_at",
    "Orders.",
    nested={"orders__lines": [("sku", "text")], "orders__notes": [("text", "text")]},
)


CROSSED = "has 2 rows whose _dlt_root_id is not the root of their row in orders"


def checked(
    root: Path,
    change: str = "select 1",
    table: Table = ORDERS,
    declared: dict[str, TTableSchemaColumns] = DECLARED,
) -> Checked:
    """What the check finds in two orders with a line each and no notes, as
    another pipeline merges them, after ``change``."""
    pipeline = duckdb_pipeline(root)
    order = {"total": Decimal(1), "updated_at": noon(LAST), "lines": [{"sku": "s"}]}
    rows = [{"id": 1, **order}, {"id": 2, **order}]
    orders = dlt.resource(
        rows,
        name="orders",
        primary_key="id",
        write_disposition="merge",
        columns=DECLARED["orders"],
    )
    _ = pipeline.run(orders)
    with pipeline.sql_client() as opened:
        _ = opened.execute_sql(change)
    where = (pipeline.destination, "raw")
    return check(where, [table], declared, ([str(LAST)], ZoneInfo("America/New_York")))


@pytest.mark.parametrize(
    ("change", "problems"),
    [
        (
            "delete from raw.orders where id = 1",
            ["orders__lines has 1 rows whose _dlt_parent_id is no row of orders"],
        ),
        (
            (
                "alter table raw.orders__lines alter _dlt_root_id drop not null; "
                "update raw.orders__lines set _dlt_root_id = null"
            ),
            [f"orders__lines {CROSSED}"],
        ),
        (
            "alter table raw.orders alter total type decimal(10, 2)",
            ["orders: total holds fewer digits than its declared decimal"],
        ),
        (
            "insert into raw.orders__lines select * from raw.orders__lines",
            ["orders__lines repeats 2 values of _dlt_id"],
        ),
        (
            "update raw.orders set _dlt_id = 'same'",
            ["orders repeats 1 values of _dlt_id"],
        ),
        (
            (
                "update raw.orders__lines as line set _dlt_root_id = other._dlt_id "
                "from raw.orders as other where other._dlt_id != line._dlt_root_id"
            ),
            [f"orders__lines {CROSSED}"],
        ),
    ],
)
def test_a_merge_can_replace_every_nested_row_and_round_nothing(
    tmp_path: Path, change: str, problems: list[str]
) -> None:
    found = checked(tmp_path, change)

    assert found.problems == problems


@pytest.mark.parametrize(
    ("change", "problem"),
    [
        (
            "alter table raw.orders alter updated_at type timestamp",
            "updated_at is a timestamp without a time zone, not with one",
        ),
        (
            (
                "alter table raw.orders add column account_id bigint default 1; "
                "alter table raw.orders alter account_id set not null"
            ),
            "account_id is NOT NULL, but a load can leave it empty",
        ),
        (
            "alter table raw.orders alter total set not null",
            "total is NOT NULL, but a load can leave it empty",
        ),
        (
            "alter table raw.orders alter id type integer",
            "id holds smaller numbers than its declared bigint",
        ),
    ],
)
def test_a_column_a_load_or_staging_would_trip_on_is_refused(
    tmp_path: Path, change: str, problem: str
) -> None:
    found = checked(tmp_path, change)

    assert found.problems == [f"orders: {problem}"]


def test_a_source_without_declared_columns_may_have_required_ones(
    tmp_path: Path,
) -> None:
    """A SQL source's columns are as strict as its database's."""
    strict = "alter table raw.orders alter total set not null"

    assert checked(tmp_path, strict, declared={}).problems == []


def test_a_nested_table_the_copy_lacks_is_named_and_not_refused(
    tmp_path: Path,
) -> None:
    found = checked(tmp_path)

    assert found.problems == []
    assert found.absent == ["orders__notes"]
    assert found.rows == {"orders": 2, "orders__lines": 2}
    assert (found.empty_days, found.unchecked) == ({"orders": []}, {})


def test_the_preview_names_what_it_could_not_check(tmp_path: Path) -> None:
    text = "alter table raw.orders alter updated_at type varchar"
    found = checked(tmp_path, text, declared={})

    assert found.problems == []
    assert found.unchecked == {"orders": ["columns", "days"]}
    assert found.empty_days == {}


def test_a_table_whose_source_declares_no_columns_still_needs_its_key(
    tmp_path: Path,
) -> None:
    gone = (
        "alter table raw.orders alter id drop not null; "
        "update raw.orders set id = null where id = 1"
    )

    assert checked(tmp_path, gone, declared={}).problems == [
        "orders has 1 rows without id"
    ]


def test_names_are_looked_up_as_dlt_stores_them(tmp_path: Path) -> None:
    camel = replace(ORDERS, primary_key=("Id",), window_field="updatedAt")
    found = checked(tmp_path, table=camel, declared={})

    assert found.problems == []
    assert found.empty_days == {"orders": []}


def test_a_timestamp_without_a_time_zone_is_utc(tmp_path: Path) -> None:
    """02:00 UTC the day after is still the last day in New York."""
    late = (
        "alter table raw.orders alter updated_at type timestamp "
        f"using timestamp '{TODAY} 02:00:00'"
    )

    assert checked(tmp_path, late, declared={}).empty_days == {"orders": []}
