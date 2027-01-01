"""Checks and publications whose last successful build is missing or replaced,
and drafts that leave nothing to run (ADR 0079)."""

from collections.abc import Mapping
from pathlib import Path

import dagster as dg
import pytest

from analytics_transformations import dbt_state
from analytics_transformations.dbt_runs import EVERYTHING, Narrowing, Unloaded, Where
from analytics_transformations.defs import dbt_build, dbt_check
from tests.client_repository import (
    commit_file,
)
from tests.dbt_check_builds import (
    DAILY,
    TOTAL,
    TOTAL_PATH,
    WEEKLY_YAML,
    nodes_of,
    sample,
    schemas,
)
from tests.model_build import rows

pytestmark = pytest.mark.dbt("fqn:*", "source:*")


def test_publication_applies_the_committed_change_and_keeps_unrelated_views(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, env = sample(tmp_path)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    # Use the same process settings for the baseline and the publication.
    job = dbt_build.build_definitions(False).resolve_job_def(dbt_build.JOB_NAME)
    assert job.execute_in_process().success
    _ = commit_file(repo, TOTAL_PATH, TOTAL.replace("sum(", "10 + sum("))

    result = job.execute_in_process(tags={"analytics/dbt-scope": "changes"})

    assert result.success
    [output] = [
        event
        for event in result.all_node_events
        if event.event_type == dg.DagsterEventType.STEP_OUTPUT
    ]
    kept = output.step_output_data.metadata["kept_views"]
    assert isinstance(kept, dg.IntMetadataValue) and (kept.value or 0) > 0
    assert rows(
        tmp_path / "warehouse.duckdb",
        "select order_count from local_marts.fct_orders__total",
    ) == [(13,)]


def test_a_publication_without_a_baseline_cannot_rebuild_everything(
    tmp_path: Path,
) -> None:
    repo, env = sample(tmp_path)
    dbt_state.forget(env, "local")
    _ = commit_file(repo, TOTAL_PATH, TOTAL.replace("sum(", "10 + sum("))
    with pytest.raises(dg.Failure, match="Build models"):
        _ = dbt_build.build(env, publishing=True)
    assert rows(
        tmp_path / "warehouse.duckdb",
        "select order_count from local_marts.fct_orders__total",
    ) == [(3,)]


def test_a_check_a_build_overlaps_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, env = sample(tmp_path)
    body = (repo / DAILY).read_text() + "-- Reviewed.\n"
    commit = commit_file(repo, DAILY, body, branch="draft")
    build = dbt_check.dbt_build

    def overlapped(
        env: Mapping[str, str],
        where: Where,
        skip: Unloaded,
        narrowing: Narrowing = EVERYTHING,
    ) -> None:
        # A build of the environment's namespace starts meanwhile.
        dbt_state.forget(env, "local")
        build(env, where, skip, narrowing)

    monkeypatch.setattr(dbt_check, "dbt_build", overlapped)

    with pytest.raises(dg.Failure, match="ran while the check read") as failure:
        _ = dbt_check.check(env, commit, "overlap")

    assert failure.value.metadata["deferred_to"] == dg.MetadataValue.text("local")


def test_missing_state_preserves_the_previous_scratch_build(tmp_path: Path) -> None:
    repo, env = sample(tmp_path)
    commit = commit_file(repo, TOTAL_PATH, TOTAL + "-- Reviewed.\n", branch="draft")
    _ = dbt_check.check(env, commit, "again")
    dbt_state.forget(env, "local")

    with pytest.raises(dg.Failure, match="no compatible build") as failure:
        _ = dbt_check.check(env, commit, "again")

    assert not nodes_of(failure.value.metadata)
    assert rows(
        tmp_path / "warehouse.duckdb",
        "select order_count from local_check_again_marts.fct_orders__total",
    ) == [(3,)]


def test_an_empty_selection_cannot_pass_or_build_unrelated_models(
    tmp_path: Path,
) -> None:
    repo, env = sample(tmp_path)
    commit = commit_file(repo, "transform/README.md", "Notes.\n", branch="draft")

    with pytest.raises(dg.Failure, match="no runnable changes") as failure:
        _ = dbt_check.check(env, commit, "same")

    assert not nodes_of(failure.value.metadata)
    assert "local_check_same_staging" not in schemas(tmp_path / "warehouse.duckdb")


def test_a_new_description_checks_its_own_model_alone(tmp_path: Path) -> None:
    repo, env = sample(tmp_path)
    path = "transform/models/marts/_marts__models.yml"
    said = "Non-test Shopify orders in all."
    assert said in WEEKLY_YAML
    body = (repo / path).read_text().replace(said, "Every order but the tests.")
    commit = commit_file(repo, path, body, branch="draft")

    report = dbt_check.check(env, commit, "described")

    built = {node.node for node in report.nodes if node.node.startswith("model.")}
    assert {id_.rsplit(".", 1)[-1] for id_ in built} == {"fct_orders__total"}
    assert any(node.node.startswith("test.") for node in report.nodes)
