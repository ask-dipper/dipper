"""Checks and publications whose last successful build is missing or replaced,
and drafts that leave nothing to run (ADR 0079)."""

from collections.abc import Mapping
from pathlib import Path

import dagster as dg
import pytest

from analytics_transformations import dbt_state
from analytics_transformations.dbt_runs import EVERYTHING, Narrowing, Unloaded, Where
from analytics_transformations.defs import dbt_build, dbt_check
from tests.client_files import write_client
from tests.client_repository import (
    commit_file,
    kept_env,
    toolkit_repository,
)
from tests.dbt_check_builds import (
    DAILY,
    EVENTS,
    TOTAL,
    TOTAL_PATH,
    nodes_of,
    sample,
    schemas,
)
from tests.model_build import rows
from tests.shopify_order_fixtures import GOOD_LINES, GOOD_ORDERS, write_raw
from tests.starting_points import StartingPoints

pytestmark = pytest.mark.dbt("fqn:*", "source:*")


def test_publication_applies_the_committed_change_and_keeps_unrelated_views(
    projects: StartingPoints, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, env = sample(projects)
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
        repo.parent / "warehouse.duckdb",
        "select order_count from local_marts.fct_orders__total",
    ) == [(13,)]


def test_a_publication_without_a_baseline_cannot_rebuild_everything(
    projects: StartingPoints,
) -> None:
    repo, env = sample(projects)
    dbt_state.forget(env, "local")
    _ = commit_file(repo, TOTAL_PATH, TOTAL.replace("sum(", "10 + sum("))
    with pytest.raises(dg.Failure, match="Build models"):
        _ = dbt_build.build(env, publishing=True)
    assert rows(
        repo.parent / "warehouse.duckdb",
        "select order_count from local_marts.fct_orders__total",
    ) == [(3,)]


def test_a_check_a_build_overlaps_fails(
    projects: StartingPoints, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, env = sample(projects)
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


def test_missing_state_preserves_the_previous_scratch_build(
    projects: StartingPoints,
) -> None:
    repo, env = sample(projects)
    commit = commit_file(repo, TOTAL_PATH, TOTAL + "-- Reviewed.\n", branch="draft")
    _ = dbt_check.check(env, commit, "again")
    dbt_state.forget(env, "local")

    with pytest.raises(dg.Failure, match="no compatible build") as failure:
        _ = dbt_check.check(env, commit, "again")

    assert not nodes_of(failure.value.metadata)
    assert rows(
        repo.parent / "warehouse.duckdb",
        "select order_count from local_check_again_marts.fct_orders__total",
    ) == [(3,)]


def test_an_empty_selection_cannot_pass_or_build_unrelated_models(
    projects: StartingPoints,
) -> None:
    repo, env = sample(projects)
    commit = commit_file(repo, "transform/README.md", "Notes.\n", branch="draft")

    with pytest.raises(dg.Failure, match="no runnable changes") as failure:
        _ = dbt_check.check(env, commit, "same")

    assert not nodes_of(failure.value.metadata)
    assert "local_check_same_staging" not in schemas(repo.parent / "warehouse.duckdb")


def test_a_draft_that_changes_only_unloaded_staging_stops(
    tmp_path: Path,
) -> None:
    repo = toolkit_repository(tmp_path)
    write_raw(tmp_path / "warehouse.duckdb", GOOD_ORDERS, GOOD_LINES)
    # Klaviyo is turned on but has never loaded.
    env = {
        **kept_env(tmp_path, repo),
        **write_client(tmp_path / "config", "shopify_orders", "klaviyo"),
    }
    built = dbt_build.build(env)
    assert EVENTS in built.skipped.models
    rel = "transform/models/staging/klaviyo/stg_klaviyo__events.sql"
    body = (repo / rel).read_text() + "\n-- Reviewed.\n"
    commit = commit_file(repo, rel, body, branch="draft")

    with pytest.raises(dg.Failure, match="no runnable changes") as failure:
        _ = dbt_check.check(env, commit, "unloaded")

    assert not nodes_of(failure.value.metadata)
    assert "local_check_unloaded_staging" not in schemas(tmp_path / "warehouse.duckdb")
