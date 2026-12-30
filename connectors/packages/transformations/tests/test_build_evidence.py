"""What each build says it did to every model (ADR 0122)."""

import json
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path

import dagster as dg
import duckdb
import pytest
from analytics_client_config.run_tags import AFTER_LOADS

from analytics_transformations import build_evidence, dbt_after_loads, dbt_state
from analytics_transformations.build_evidence import (
    LABEL,
    DagsterRun,
    Finished,
    Planned,
    Timing,
    evidence,
)
from analytics_transformations.dbt_runs import EVERYTHING
from analytics_transformations.defs import dbt_build
from analytics_transformations.first_loads import Loads
from analytics_transformations.manifest_values import mapping, sequence
from analytics_transformations.model_ledger import (
    LEDGER,
    read_ledger,
    write_ledger,
)
from tests.client_repository import commit_file, kept_env, toolkit_repository
from tests.evidence_fixture import (
    ATTRIBUTION,
    OLD,
    ORDERS,
    SALES,
    TOUCHES,
    VIEW,
    entries,
    finished,
    last_builds,
    named,
    planned_build,
)
from tests.shopify_order_fixtures import GOOD_LINES, GOOD_ORDERS, write_raw

pytestmark = pytest.mark.dbt("fqn:*", "source:*")


def test_only_models_dbt_built_count_as_built() -> None:
    changes = dbt_after_loads.Changes(loads=frozenset({ORDERS}))
    planned = planned_build({**OLD, ORDERS: "db.raw_orders=6:3;rows=4"}, changes)
    planned = Planned(
        planned.read,
        planned.manifest,
        planned.inventory,
        dbt_after_loads.AfterLoads(
            EVERYTHING, tables=(ATTRIBUTION,), scope="changed_inputs", changes=changes
        ),
    )

    found = evidence(
        planned, finished(sales="success"), last_builds(), DagsterRun("now")
    )

    assert list(entries(found.report)) == [SALES]
    assert found.report["unchanged"] == [ATTRIBUTION]
    before = last_builds()[ATTRIBUTION]
    assert found.report["last_built"] == {ATTRIBUTION: before.built_at}
    # A successful run moves only the last success of what it built.
    assert found.ledger[ATTRIBUTION] == before
    assert found.ledger[SALES].run == "now"
    assert found.ledger[SALES].read_at == planned.read.after.isoformat()
    assert found.ledger[SALES].read_by == planned.read.by.isoformat()
    assert found.report["tests"] == {
        "passed": 1,
        "warned": 0,
        "failed": 0,
        "skipped": 0,
    }


def test_an_input_with_no_mark_to_compare_is_unknown() -> None:
    now = {TOUCHES: OLD[TOUCHES]}
    changes = dbt_after_loads.Changes(unmarked=frozenset({ORDERS}))

    found = evidence(
        planned_build(now, changes),
        finished(sales="success"),
        last_builds(),
        DagsterRun(),
    )

    assert named(found.report, SALES) == ([], False)
    assert entries(found.report)[SALES]["why"] == ["unknown_input"]


def test_a_failed_and_a_skipped_model_keep_their_last_success() -> None:
    found = evidence(
        planned_build(OLD),
        finished(view="error", sales="skipped", attribution="partial success"),
        last_builds(),
        DagsterRun(),
    )

    said = entries(found.report)
    assert said[VIEW]["status"] == "failed"
    # dbt gave no times: unknown, not zero.
    assert (said[VIEW]["started_at"], said[VIEW]["seconds"]) == (None, None)
    assert said[SALES]["status"] == "skipped"
    assert said[SALES]["why"] == ["upstream_failed"]
    assert said[ATTRIBUTION]["status"] == "failed"
    assert found.ledger == last_builds()


def test_a_run_dbt_never_reported_leaves_nothing_said_to_be_unchanged() -> None:
    changes = dbt_after_loads.Changes()
    stopped = Finished(complete=False)

    found = evidence(
        planned_build(OLD, changes, (SALES,)),
        stopped,
        last_builds(),
        DagsterRun(),
    )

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


NO_OFFSET = json.dumps(
    {
        "format": 1,
        "models": {
            "a": {
                "built_at": "2026-07-04T10:00:00",
                "read_at": "2026-07-04T10:00:00",
                "read_by": "2026-07-04T10:00:00",
                "run": "",
                "marks": {},
            }
        },
    }
)


def test_a_ledger_that_cant_be_read_is_empty(tmp_path: Path) -> None:
    env = {dbt_state.STATE_VARIABLE: str(tmp_path)}
    assert read_ledger(env, "local") == {}
    write_ledger(env, "local", last_builds())
    assert read_ledger(env, "local") == last_builds()
    for broken in (
        "{",
        "[]",
        '{"format": 0}',
        '{"format": 1, "models": {"a": {}}}',
        NO_OFFSET,
    ):
        _ = (tmp_path / "local" / LEDGER).write_text(broken)
        assert read_ledger(env, "local") == {}
    (tmp_path / "local" / LEDGER).unlink()
    (tmp_path / "local" / LEDGER).mkdir()
    assert read_ledger(env, "local") == {}
    # Without a folder nothing is kept, and nothing fails.
    write_ledger({}, "local", last_builds())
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

    built = entries(first)
    assert first["scope"] == "nothing_to_compare"
    assert {built[id_]["status"] for id_ in (COUNTED, CONSTANT)} == {"built"}
    assert built[COUNTED]["kind"] == "table"
    assert built[COUNTED]["why"] == ["whole_project"]
    assert built[COUNTED]["loads_known"] is False
    assert isinstance(built[COUNTED]["seconds"], float)
    # Nothing loaded, so the run succeeded without building either table.
    assert idle["scope"] == "changed_inputs"
    assert not {COUNTED, CONSTANT} & entries(idle).keys()
    assert {COUNTED, CONSTANT} <= set(sequence(idle["unchanged"]))
    assert entries(second)[COUNTED]["why"] == ["new_load"]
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
    assert entries(failed)[CONSTANT]["status"] == "failed"
    assert entries(failed)[COUNTED]["status"] == "built"
    assert mapping(failed["last_built"])[CONSTANT] == built[CONSTANT]["ended_at"]
    assert "no_column" not in json.dumps(failed)

    fixed = CONFIG + "select 2 as id\n"
    _ = commit_file(repo, "transform/models/constant.sql", fixed)
    retry = _said(dbt_build.build(env, by_sensor=True).evidence)
    assert retry["scope"] == "nothing_to_compare"
    assert entries(retry)[CONSTANT]["status"] == "built"
    # The failed run built it from the third load, so nothing is new to it.
    assert named(retry, COUNTED) == ([], True)


@pytest.mark.usefixtures("_one_day")
def test_a_build_that_was_killed_leaves_its_models_last_builds_unknown(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, database, env = _project(tmp_path)
    first = _said(dbt_build.build(env, by_sensor=True).evidence)
    _load(database, "2")

    def killed(*_: object) -> None:
        raise KeyboardInterrupt

    with monkeypatch.context() as patched:
        patched.setattr(dbt_build, "dbt_build", killed)
        with pytest.raises(KeyboardInterrupt):
            _ = dbt_build.build(env, by_sensor=True)

    # It left the constant in place, and may have built the count.
    left = read_ledger(env, "local")
    assert left[CONSTANT].built_at == entries(first)[CONSTANT]["ended_at"]
    assert COUNTED not in left


@pytest.mark.usefixtures("_one_day")
def test_a_report_that_goes_wrong_never_changes_how_a_build_ends(
    tmp_path: Path,
) -> None:
    repo, _, env = _project(tmp_path)

    def unreachable(_: datetime) -> Loads:
        raise dg.DagsterInvariantViolationError("no instance")

    broken = DagsterRun("run", unreachable)
    _ = dbt_build.build(env, by_sensor=True)
    _ = (repo / "transform/models/constant.sql").write_text(CONFIG + "select 3 as id")
    again = dbt_build.build(env, dagster=broken)
    assert again.commit is not None

    _ = commit_file(repo, "transform/models/constant.sql", CONFIG + "select nope\n")
    with pytest.raises(dg.Failure, match="nope"):
        _ = dbt_build.build(env, dagster=broken)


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

    with dg.instance_for_test() as instance:
        tags = {AFTER_LOADS: "orders_load"}
        built = job.execute_in_process(tags=tags, instance=instance)
        _ = commit_file(
            repo, "transform/models/constant.sql", CONFIG + "select no_column\n"
        )
        failed = job.execute_in_process(raise_on_error=False, instance=instance)

        # A later run leaves an earlier one's report as it was.
        [output] = [
            event.dagster_event
            for event in instance.all_logs(built.run_id)
            if event.dagster_event and event.dagster_event.is_successful_output
        ]
    said = _said(output.step_output_data.metadata)
    assert said["format"] == build_evidence.FORMAT
    assert entries(said)[CONSTANT]["status"] == "built"
    [failure] = [event for event in failed.all_events if event.is_step_failure]
    user_failure = failure.step_failure_data.user_failure_data
    assert user_failure is not None
    assert entries(_said(user_failure.metadata))[CONSTANT]["status"] == "failed"
