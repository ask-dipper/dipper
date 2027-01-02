import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast

import dagster as dg
import duckdb
import pytest
from dagster._core.storage.tags import RUN_FAILURE_REASON_TAG
from pydantic import ValidationError

from analytics_transformations.defs import (
    dbt_check,
    dbt_check_drop,
    dbt_check_keep,
)
from analytics_transformations.defs import dbt_check_sweep as module
from analytics_transformations.drops import CHECK_SIZES
from tests.client_repository import DBT, mounted_env, toolkit_repository
from tests.run_reports import report

NAMES = ["old", "fresh", "running", "held", "crashed", "stranger"]
STATUS = dg.DagsterRunStatus


@pytest.fixture
def warehouse(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A scratch build for each of ``NAMES``, beside schemas people read."""
    repo = toolkit_repository(tmp_path)
    for key, value in mounted_env(tmp_path, repo).items():
        monkeypatch.setenv(key, value)
    monkeypatch.setenv("ANALYTICS_TOOLKIT_DBT", str(DBT))
    path = tmp_path / "warehouse.duckdb"
    with duckdb.connect(str(path)) as con:
        for schema in [*(f"local_check_{name}_marts" for name in NAMES), "local_marts"]:
            _ = con.execute(f"create schema {schema}")
            _ = con.execute(f"create table {schema}.orders as select 1 as id")
    return path


def _schemas(path: Path) -> set[str]:
    with duckdb.connect(str(path), read_only=True) as con:
        rows: list[tuple[object, ...]] = con.execute(
            "select schema_name from information_schema.schemata"
        ).fetchall()
    return {str(name) for (name,) in rows if str(name).startswith("local_")}


@pytest.fixture
def dropping(warehouse: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The warehouse, where client.yaml lets the sweep drop."""
    config = tmp_path / "sweep.yaml"
    current = Path(os.environ["ANALYTICS_CLIENT_CONFIG"])
    _ = config.write_text(current.read_text() + "\ndbt: {drop_expired_checks: true}\n")
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(config))
    return warehouse


def _ran(
    instance: dg.DagsterInstance,
    config: dict[str, object],
    status: dg.DagsterRunStatus,
    hours: float = 0,
) -> str:
    """A check, or a request to keep one for ``days``, that ended ``hours`` ago
    or is still going."""
    job, op = (
        (dbt_check_keep.JOB_NAME, "keep_dbt_check")
        if "days" in config
        else (dbt_check.JOB_NAME, "check_dbt_draft")
    )
    run = instance.add_run(
        dg.DagsterRun(
            job_name=job,
            run_config={"ops": {op: {"config": config}}},
            status=STATUS.STARTED,
        )
    )
    if status is STATUS.STARTED:
        return run.run_id
    event = {
        STATUS.SUCCESS: dg.DagsterEventType.RUN_SUCCESS,
        STATUS.FAILURE: dg.DagsterEventType.RUN_FAILURE,
    }[status]
    ended = datetime.now(UTC) - timedelta(hours=hours)
    instance.run_storage.handle_run_event(
        run.run_id,
        dg.DagsterEvent(event_type_value=event.value, job_name=job),
        update_timestamp=ended,
    )
    return run.run_id


def _check(name: str) -> dict[str, object]:
    return {"ref": "x", "name": name}


def _history(instance: dg.DagsterInstance) -> None:
    _ = _ran(instance, _check("old"), STATUS.SUCCESS, hours=30)
    _ = _ran(instance, _check("fresh"), STATUS.FAILURE, hours=2)
    _ = _ran(instance, _check("running"), STATUS.SUCCESS, hours=99)
    _ = _ran(instance, _check("running"), STATUS.STARTED)
    _ = _ran(instance, _check("held"), STATUS.SUCCESS, hours=99)
    _ = _ran(instance, {"name": "held", "days": 7}, STATUS.SUCCESS, hours=98)
    died = _ran(instance, _check("crashed"), STATUS.FAILURE, hours=1)
    instance.add_run_tags(died, {RUN_FAILURE_REASON_TAG: "RUN_EXCEPTION"})


def _states(result: dg.ExecuteInProcessResult) -> dict[str, object]:
    builds = cast(list[dict[str, object]], report(result)["builds"])
    return {
        str(build["namespace"]).removeprefix("local_check_"): build["state"]
        for build in builds
    }


def test_the_sweep_only_reports_until_client_yaml_lets_it_drop(
    warehouse: Path,
) -> None:
    before = _schemas(warehouse)
    with dg.instance_for_test() as instance:
        _history(instance)
        result = module.job.execute_in_process(instance=instance)

    assert set(report(result)) == set(module.METADATA)
    assert report(result)["drops"] is False
    assert _states(result) == {
        "old": "expired",
        "fresh": "recent",
        "running": "active",
        "held": "kept",
        "crashed": "expired",
        "stranger": "unmatched",
    }
    assert _schemas(warehouse) == before


def test_the_sweep_drops_only_what_expired(dropping: Path) -> None:
    before = _schemas(dropping)
    with dg.instance_for_test() as instance:
        _history(instance)
        first = module.job.execute_in_process(instance=instance)
        again = module.job.execute_in_process(instance=instance)

    assert _states(first)["old"] == _states(first)["crashed"] == "dropped"
    gone = {"local_check_old_marts", "local_check_crashed_marts"}
    assert _schemas(dropping) == before - gone
    assert "old" not in _states(again)


def test_a_run_that_only_reports_drops_nothing(dropping: Path) -> None:
    before = _schemas(dropping)
    settings = {"ops": {"sweep_dbt_checks": {"config": {"report_only": True}}}}
    with dg.instance_for_test() as instance:
        _history(instance)
        result = module.job.execute_in_process(instance=instance, run_config=settings)

    assert report(result)["drops"] is True
    assert _states(result)["old"] == "expired"
    assert _schemas(dropping) == before


def test_each_build_is_told_with_its_name_and_size(
    warehouse: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    alone = dbt_check_drop.run_alone

    def measured(env: dict[str, str], macro: str, namespace: str) -> str:
        if macro != CHECK_SIZES:
            return alone(env, macro, namespace)
        return (
            "analytics-bytes local_check_old_marts 2048\n"
            "12:00:01  analytics-bytes local_check_stranger_marts 0\n"
        )

    monkeypatch.setattr(dbt_check_drop, "run_alone", measured)
    with dg.instance_for_test() as instance:
        _history(instance)
        result = module.job.execute_in_process(instance=instance)

    builds = cast(list[dict[str, object]], report(result)["builds"])
    assert {tuple(build) for build in builds} == {module.BUILD_FIELDS}
    told = {build["namespace"]: (build["name"], build["bytes"]) for build in builds}
    assert told["local_check_old"] == ("old", 2048)
    assert told["local_check_stranger"] == (None, 0)
    assert told["local_check_fresh"] == ("fresh", None)
    assert warehouse.exists()


def test_checks_that_cant_be_measured_are_still_dropped(
    dropping: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    alone = dbt_check_drop.run_alone

    def unmeasured(env: dict[str, str], macro: str, namespace: str) -> str:
        if macro == CHECK_SIZES:
            raise RuntimeError("not authorized")
        return alone(env, macro, namespace)

    monkeypatch.setattr(dbt_check_drop, "run_alone", unmeasured)
    with dg.instance_for_test() as instance:
        _history(instance)
        result = module.job.execute_in_process(instance=instance)

    assert _states(result)["old"] == "dropped"
    assert "local_check_old_marts" not in _schemas(dropping)


def test_a_drop_that_fails_leaves_the_others_dropped_and_fails_the_run(
    dropping: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    drop = dbt_check_drop.drop_namespace

    def broken(env: dict[str, str], namespace: str) -> list[str]:
        if namespace == "local_check_crashed":
            raise RuntimeError("no connection")
        return drop(env, namespace)

    monkeypatch.setattr(dbt_check_drop, "drop_namespace", broken)
    with dg.instance_for_test() as instance:
        _history(instance)
        with pytest.raises(dg.Failure, match="local_check_crashed"):
            _ = module.job.execute_in_process(instance=instance)

    assert "local_check_old_marts" not in _schemas(dropping)
    assert "local_check_crashed_marts" in _schemas(dropping)


@pytest.mark.parametrize("state", ["active", "kept"])
def test_a_check_queued_or_kept_during_the_sweep_keeps_its_build(
    state: str, dropping: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    checks = module.checks
    with dg.instance_for_test() as instance:
        _history(instance)

        def queued_after(
            asked: dg.DagsterInstance, env: dict[str, str]
        ) -> module.Checks:
            known = checks(asked, env)
            if state == "active":
                _ = _ran(instance, _check("old"), STATUS.STARTED)
            else:
                _ = _ran(instance, {"name": "old", "days": 1}, STATUS.SUCCESS)
            return known

        monkeypatch.setattr(module, "checks", queued_after)
        result = module.job.execute_in_process(instance=instance)

    assert _states(result)["old"] == state
    assert "local_check_old_marts" in _schemas(dropping)


def test_the_latest_request_says_how_long_a_build_is_kept(
    warehouse: Path,
) -> None:
    keep = dbt_check_keep.job
    with dg.instance_for_test() as instance:
        for days in (7, 0):
            settings = {"name": "held", "days": days}
            result = keep.execute_in_process(
                run_config={"ops": {"keep_dbt_check": {"config": settings}}},
                instance=instance,
            )
        kept = dbt_check_keep.kept(instance, os.environ)

    assert report(result)["namespace"] == "local_check_held"
    assert kept["local_check_held"] <= datetime.now(UTC)
    assert warehouse.exists()


@pytest.mark.parametrize("days", [-1, 15])
def test_a_build_is_kept_two_weeks_at_most(days: int) -> None:
    settings = {"name": "held", "days": days}
    with pytest.raises(ValidationError):
        _ = dbt_check_keep.job.execute_in_process(
            run_config={"ops": {"keep_dbt_check": {"config": settings}}}
        )


def test_the_sweep_runs_without_anyone_turning_it_on() -> None:
    assert module.schedule.default_status is dg.DefaultScheduleStatus.RUNNING
