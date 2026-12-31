"""Builds the sensor starts leave tables in place, and still run what changed
(ADR 0086)."""

from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config.run_tags import AFTER_LOADS

from analytics_transformations import dbt_state
from analytics_transformations.defs import dbt_build
from tests.client_repository import (
    commit_file,
)
from tests.dbt_state_builds import (
    FROM_NOTHING,
    FROM_ORDERS,
    mark_tables,
    marked_tables,
    one_day,
    with_tables,
)

pytestmark = pytest.mark.dbt("fqn:*", "source:*")


@pytest.fixture(autouse=True)
def _one_day(monkeypatch: pytest.MonkeyPatch) -> None:
    one_day(monkeypatch)


def test_a_build_the_sensor_starts_leaves_tables_with_no_new_load(
    tmp_path: Path,
) -> None:
    database, env = with_tables(tmp_path)
    first = dbt_build.build(env, by_sensor=True)
    mark_tables(database)

    second = dbt_build.build(env, by_sensor=True)

    assert first.kept_tables == 0
    assert second.kept_tables == 2
    assert marked_tables(database) == {FROM_ORDERS, FROM_NOTHING}


def _unit_test(expected: int) -> str:
    rows = f"{{rows: [{{id: {expected}}}]}}"
    return (
        "unit_tests:\n"
        f"  - name: constant_is_one\n    model: {FROM_NOTHING}\n"
        f"    given: []\n    expect: {rows}\n"
    )


def test_a_changed_unit_test_runs_though_its_table_has_no_new_load(
    tmp_path: Path,
) -> None:
    database, env = with_tables(tmp_path)
    repo = tmp_path / "client"
    tests = "transform/models/unit_tests.yml"
    _ = commit_file(repo, tests, _unit_test(1))
    _ = dbt_build.build(env, by_sensor=True)
    mark_tables(database)

    unchanged = dbt_build.build(env, by_sensor=True)
    _ = commit_file(repo, tests, _unit_test(999))

    assert unchanged.kept_tables == 2
    with pytest.raises(dg.Failure, match="constant_is_one"):
        _ = dbt_build.build(env, by_sensor=True)


@pytest.mark.parametrize(("tags", "left"), [({AFTER_LOADS: "a_load"}, 2), ({}, 0)])
def test_only_a_run_with_the_sensors_tag_leaves_tables(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, tags: dict[str, str], left: int
) -> None:
    _, env = with_tables(tmp_path)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    job = dbt_build.build_definitions(False).resolve_job_def(dbt_build.JOB_NAME)
    assert job.execute_in_process().success

    result = job.execute_in_process(tags=tags)

    [output] = [
        event
        for event in result.all_node_events
        if event.event_type == dg.DagsterEventType.STEP_OUTPUT
    ]
    kept = output.step_output_data.metadata["kept_tables"]
    assert kept == dg.MetadataValue.int(left)


def test_a_build_that_ends_on_the_next_day_is_kept_as_of_its_first(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database, env = with_tables(tmp_path)
    _ = dbt_build.build(env, by_sensor=True)
    # The day changes while the second build runs: after it first asks.
    days = iter(["2026-07-04"])

    def today(_: object) -> str:
        return next(days, "2026-07-05")

    for module in (dbt_build, dbt_state):
        monkeypatch.setattr(module, "today", today)
    _ = dbt_build.build(env, by_sensor=True)
    mark_tables(database)

    built = dbt_build.build(env, by_sensor=True)

    assert built.kept_tables == 0
    assert marked_tables(database) == set()
