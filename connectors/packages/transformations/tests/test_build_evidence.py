"""What each build says it did to every model (ADR 0122)."""

import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import duckdb
import pytest
from analytics_client_config.run_tags import AFTER_LOADS, DATASET, LOADS_RAW

from analytics_transformations import build_evidence, dbt_after_loads, dbt_state
from analytics_transformations.build_evidence import (
    LABEL,
    DagsterRun,
    Finished,
    Planned,
    Timing,
    evidence,
)
from analytics_transformations.dbt_runs import EVERYTHING, NodeResult, Unloaded
from analytics_transformations.dbt_trigger import Run
from analytics_transformations.defs import dbt_build
from analytics_transformations.manifest_values import mapping, sequence
from analytics_transformations.model_ledger import (
    LEDGER,
    Ledger,
    Success,
    read_ledger,
    write_ledger,
)
from tests.client_repository import commit_file, kept_env, toolkit_repository
from tests.shopify_order_fixtures import GOOD_LINES, GOOD_ORDERS, write_raw

pytestmark = pytest.mark.dbt("fqn:*", "source:*")

T0 = datetime(2026, 7, 4, 10, tzinfo=UTC)
ORDERS, TOUCHES = "source.p.orders.o", "source.p.touches.t"
SALES, ATTRIBUTION = "model.p.sales", "model.p.attribution"
VIEW = "model.p.stg_orders"
OLD = {ORDERS: "db.raw_orders=5:2;rows=3", TOUCHES: "db.raw_touches=1:1;rows=9"}


def _node(kind: str, *reads: str) -> dict[str, object]:
    return {
        "resource_type": "model",
        "config": {"materialized": kind},
        "depends_on": {"nodes": list(reads), "macros": []},
    }


def _manifest() -> dict[str, object]:
    """Orders feed sales and attribution; touchpoints feed attribution."""
    nodes: dict[str, dict[str, object]] = {
        VIEW: _node("view", ORDERS),
        SALES: _node("table", VIEW),
        ATTRIBUTION: _node("incremental", VIEW, TOUCHES),
    }
    children = {
        ORDERS: [VIEW],
        TOUCHES: [ATTRIBUTION],
        VIEW: [SALES, ATTRIBUTION],
    }
    return {
        "nodes": nodes,
        "sources": {ORDERS: {}, TOUCHES: {}},
        "child_map": children,
    }


def _planned(
    loads: Mapping[str, str],
    changes: dbt_after_loads.Changes | None = None,
    kept: tuple[str, ...] = (),
) -> Planned:
    return Planned(
        T0,
        _manifest(),
        Unloaded(views=(VIEW,), present_tables=(SALES, ATTRIBUTION), loads=loads),
        dbt_after_loads.AfterLoads(
            EVERYTHING,
            tables=kept,
            scope="changed_inputs" if changes else "manual",
            changes=changes,
        ),
    )


def _finished(**statuses: str) -> Finished:
    ids = {"sales": SALES, "attribution": ATTRIBUTION, "view": VIEW}
    nodes = [NodeResult(ids[name], how, None, None) for name, how in statuses.items()]
    tests = [NodeResult("test.p.unique", "pass", None, 0)]
    return Finished([*nodes, *tests], {ids[name]: _five(name) for name in statuses})


def _five(name: str) -> Timing:
    """Five minutes, except for a node dbt gave no times."""
    if name == "view":
        return Timing()
    return Timing(T0.isoformat(), (T0 + timedelta(minutes=5)).isoformat(), 300.0)


def _ledger(at: datetime = T0 - timedelta(minutes=15)) -> Ledger:
    last = Success(at.isoformat(), at.isoformat(), "before", OLD)
    return dict.fromkeys((SALES, ATTRIBUTION, VIEW), last)


def _entries(report: Mapping[str, object]) -> dict[str, dict[str, object]]:
    """The report's models by ID, each with only the reasons published."""
    found = [mapping(each) for each in sequence(list(sequence(report["models"])))]
    for each in found:
        assert set(sequence(each["why"])) <= set(build_evidence.REASONS)
    return {str(each["id"]): each for each in found}


def _load_run(run_id: str, dataset: str | None, minutes: int) -> Run:
    tags = {**LOADS_RAW, **({DATASET: dataset} if dataset else {})}
    at = T0 - timedelta(minutes=minutes)
    return Run(run_id, f"{run_id}_load", "ingestion", at, tags)


def _loads(*runs: Run) -> DagsterRun:
    def between(after: datetime, by: datetime) -> Sequence[Run]:
        return [run for run in runs if after < run.at <= by]

    return DagsterRun("now", between)


def test_only_models_dbt_built_count_as_built() -> None:
    changes = dbt_after_loads.Changes(loads=frozenset({ORDERS}))
    planned = _planned({**OLD, ORDERS: "db.raw_orders=6:3;rows=4"}, changes)
    planned = Planned(
        planned.read_at,
        planned.manifest,
        planned.inventory,
        dbt_after_loads.AfterLoads(
            EVERYTHING, tables=(ATTRIBUTION,), scope="changed_inputs", changes=changes
        ),
    )

    found = evidence(planned, _finished(sales="success"), _ledger(), DagsterRun("now"))

    assert list(_entries(found.report)) == [SALES]
    assert found.report["unchanged"] == [ATTRIBUTION]
    before = _ledger()[ATTRIBUTION]
    assert found.report["last_built"] == {ATTRIBUTION: before.built_at}
    # A successful run moves only the last success of what it built.
    assert found.ledger[ATTRIBUTION] == before
    assert found.ledger[SALES].run == "now"
    assert found.ledger[SALES].read_at == T0.isoformat()
    assert found.report["tests"] == {
        "passed": 1,
        "warned": 0,
        "failed": 0,
        "skipped": 0,
    }


def test_a_model_names_only_the_datasets_it_reads_that_loaded() -> None:
    now = {ORDERS: "db.raw_orders=6:3;rows=4", TOUCHES: "db.raw_touches=2:2;rows=9"}
    changes = dbt_after_loads.Changes(loads=frozenset({ORDERS, TOUCHES}))
    runs = _loads(
        _load_run("old", "raw_orders", 20),
        _load_run("orders", "raw_orders", 10),
        _load_run("touches", "RAW_TOUCHES", 5),
        _load_run("unnamed", None, 1),
    )

    found = evidence(
        _planned(now, changes),
        _finished(sales="success", attribution="success"),
        _ledger(),
        runs,
    )

    entries = _entries(found.report)
    assert entries[SALES]["inputs"] == ["raw_orders"]
    assert entries[ATTRIBUTION]["inputs"] == ["raw_orders", "raw_touches"]
    assert entries[SALES]["why"] == ["new_load"]
    listed = [mapping(each) for each in sequence(list(sequence(found.report["loads"])))]
    assert [(each["run"], each["dataset"]) for each in listed] == [
        ("orders", "raw_orders"),
        ("touches", "raw_touches"),
        ("unnamed", None),
    ]


def test_an_input_with_no_mark_to_compare_is_unknown() -> None:
    now = {TOUCHES: OLD[TOUCHES]}
    changes = dbt_after_loads.Changes(unmarked=frozenset({ORDERS}))

    found = evidence(
        _planned(now, changes), _finished(sales="success"), _ledger(), DagsterRun()
    )

    assert _entries(found.report)[SALES]["inputs"] is None
    assert _entries(found.report)[SALES]["why"] == ["unknown_input"]


def test_a_failed_and_a_skipped_model_keep_their_last_success() -> None:
    found = evidence(
        _planned(OLD),
        _finished(view="error", sales="skipped", attribution="partial success"),
        _ledger(),
        DagsterRun(),
    )

    entries = _entries(found.report)
    assert entries[VIEW]["status"] == "failed"
    # dbt gave no times: unknown, not zero.
    assert (entries[VIEW]["started_at"], entries[VIEW]["seconds"]) == (None, None)
    assert entries[SALES]["status"] == "skipped"
    assert entries[SALES]["why"] == ["upstream_failed"]
    assert entries[ATTRIBUTION]["status"] == "failed"
    assert found.ledger == _ledger()


def test_a_run_dbt_never_reported_leaves_nothing_said_to_be_unchanged() -> None:
    changes = dbt_after_loads.Changes()
    stopped = Finished(complete=False)

    found = evidence(_planned(OLD, changes, (SALES,)), stopped, _ledger(), DagsterRun())

    assert found.report["complete"] is False
    assert found.report["unchanged"] == []


def test_dbts_times_are_utc_and_what_it_leaves_out_is_unknown(tmp_path: Path) -> None:
    timed = {
        "unique_id": SALES,
        "status": "success",
        "execution_time": 300.12345,
        "timing": [
            {"started_at": "2026-07-04T10:00:00Z", "completed_at": None},
            {
                "started_at": "2026-07-04T10:00:01Z",
                "completed_at": "2026-07-04T10:05:01Z",
            },
        ],
    }
    skipped: dict[str, object] = {
        "unique_id": ATTRIBUTION,
        "status": "skipped",
        "execution_time": 0,
        "timing": [],
    }
    _ = (tmp_path / "run_results.json").write_text(
        json.dumps({"results": [timed, skipped]})
    )

    found = Finished.read(tmp_path, passed=True)

    assert found.timings == {
        SALES: Timing(
            "2026-07-04T10:00:00+00:00", "2026-07-04T10:05:01+00:00", 300.123
        ),
        ATTRIBUTION: Timing(),
    }
    # No result from a build that passed means it had nothing to run.
    assert Finished.read(tmp_path / "none", passed=False).complete is False
    assert Finished.read(tmp_path / "none", passed=True).complete is True


def test_a_ledger_that_cant_be_read_is_empty(tmp_path: Path) -> None:
    env = {dbt_state.STATE_VARIABLE: str(tmp_path)}
    assert read_ledger(env, "local") == {}
    write_ledger(env, "local", _ledger())
    assert read_ledger(env, "local") == _ledger()
    for broken in ("{", "[]", '{"format": 0}', '{"format": 1, "models": {"a": {}}}'):
        _ = (tmp_path / "local" / LEDGER).write_text(broken)
        assert read_ledger(env, "local") == {}
    # Without a folder nothing is kept, and nothing fails.
    write_ledger({}, "local", _ledger())
    assert read_ledger({}, "local") == {}


COUNTED = "model.analytics_toolkit.orders_counted"
CONSTANT = "model.analytics_toolkit.constant"


CONFIG = "{{ config(schema='marts', materialized='table') }}\n"


def _project(tmp_path: Path) -> tuple[Path, Path, dict[str, str]]:
    """A database with one load of orders, and two tables: one reads them."""
    repo = toolkit_repository(tmp_path)
    read = "select count(*) as orders from {{ ref('stg_shopify_orders__orders') }}\n"
    _ = commit_file(repo, "transform/models/orders_counted.sql", CONFIG + read)
    _ = commit_file(repo, "transform/models/constant.sql", CONFIG + "select 1 as id\n")
    database = tmp_path / "warehouse.duckdb"
    write_raw(database, GOOD_ORDERS, GOOD_LINES)
    with duckdb.connect(str(database)) as con:
        _ = con.execute(
            "create table raw_shopify_orders._dlt_loads "
            "(load_id varchar, schema_name varchar, status bigint)"
        )
    _load(database, "1")
    return repo, database, kept_env(tmp_path, repo)


def _load(database: Path, load_id: str) -> None:
    with duckdb.connect(str(database)) as con:
        _ = con.execute(
            "insert into raw_shopify_orders._dlt_loads values (?, 'orders', 0)",
            [load_id],
        )


@pytest.fixture
def _one_day(monkeypatch: pytest.MonkeyPatch) -> None:
    def today(_: object) -> str:
        return "2026-07-04"

    for module in (dbt_build, dbt_state):
        monkeypatch.setattr(module, "today", today)


def _said(found: Mapping[str, dg.MetadataValue] | None) -> dict[str, object]:
    assert found is not None
    return mapping(found[LABEL].value)


@pytest.mark.usefixtures("_one_day")
def test_builds_say_what_they_built_kept_and_failed(tmp_path: Path) -> None:
    repo, database, env = _project(tmp_path)

    first = _said(dbt_build.build(env, by_sensor=True).evidence)
    idle = _said(dbt_build.build(env, by_sensor=True).evidence)
    _load(database, "2")
    second = _said(dbt_build.build(env, by_sensor=True).evidence)

    built = _entries(first)
    assert first["scope"] == "nothing_to_compare"
    assert {built[id_]["status"] for id_ in (COUNTED, CONSTANT)} == {"built"}
    assert built[COUNTED]["kind"] == "table"
    assert built[COUNTED]["why"] == ["whole_project"]
    assert built[COUNTED]["inputs"] is None
    assert isinstance(built[COUNTED]["seconds"], float)
    # Nothing loaded, so the run succeeded without building either table.
    assert idle["scope"] == "changed_inputs"
    assert not {COUNTED, CONSTANT} & _entries(idle).keys()
    assert {COUNTED, CONSTANT} <= set(sequence(idle["unchanged"]))
    assert _entries(second)[COUNTED]["why"] == ["new_load"]
    assert _entries(second)[COUNTED]["inputs"] == ["raw_shopify_orders"]
    assert CONSTANT in sequence(second["unchanged"])
    last = mapping(second["last_built"])
    assert last[CONSTANT] == built[CONSTANT]["ended_at"]

    # A failed build forgets the kept build, but not what was built before it.
    broken = CONFIG + "select no_column\n"
    _ = commit_file(repo, "transform/models/constant.sql", broken)
    _load(database, "3")
    with pytest.raises(dg.Failure) as raised:
        _ = dbt_build.build(env, by_sensor=True)
    failed = _said(raised.value.metadata)
    assert _entries(failed)[CONSTANT]["status"] == "failed"
    assert _entries(failed)[COUNTED]["status"] == "built"
    assert mapping(failed["last_built"])[CONSTANT] == built[CONSTANT]["ended_at"]
    assert "no_column" not in json.dumps(failed)

    fixed = CONFIG + "select 2 as id\n"
    _ = commit_file(repo, "transform/models/constant.sql", fixed)
    retry = _said(dbt_build.build(env, by_sensor=True).evidence)
    assert retry["scope"] == "nothing_to_compare"
    assert _entries(retry)[CONSTANT]["status"] == "built"
    # The failed run built it from the third load, so nothing is new to it.
    assert _entries(retry)[COUNTED]["inputs"] == []


def test_a_project_dbt_cant_read_says_nothing_was_built(tmp_path: Path) -> None:
    repo, _, env = _project(tmp_path)
    _ = commit_file(repo, "transform/models/constant.sql", "{{ no_such_macro() }}\n")

    with pytest.raises(dg.Failure) as raised:
        _ = dbt_build.build(env, by_sensor=True)

    said = _said(raised.value.metadata)
    assert (said["scope"], said["models"], said["read_at"]) == ("not_started", [], None)


@pytest.mark.usefixtures("_one_day")
def test_the_job_reports_on_success_and_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, _, env = _project(tmp_path)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    job = dbt_build.build_definitions(False).resolve_job_def(dbt_build.JOB_NAME)

    built = job.execute_in_process(tags={AFTER_LOADS: "orders_load"})
    _ = commit_file(
        repo, "transform/models/constant.sql", CONFIG + "select no_column\n"
    )
    failed = job.execute_in_process(raise_on_error=False)

    [output] = [event for event in built.all_events if event.is_successful_output]
    said = _said(output.step_output_data.metadata)
    assert said["format"] == build_evidence.FORMAT
    [failure] = [event for event in failed.all_events if event.is_step_failure]
    user_failure = failure.step_failure_data.user_failure_data
    assert user_failure is not None
    assert _entries(_said(user_failure.metadata))[CONSTANT]["status"] == "failed"
