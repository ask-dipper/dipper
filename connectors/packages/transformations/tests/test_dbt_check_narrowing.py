"""Checks that read the environment namespace's last successful build (ADR
0079): a check builds only what its draft changes and reads the rest from that
build."""

import dagster as dg
import duckdb
import pytest

from analytics_transformations.defs import dbt_check
from tests.client_repository import (
    commit_file,
)
from tests.dbt_check_builds import DAILY, TOTAL, TOTAL_PATH, nodes_of, sample, schemas
from tests.model_build import rows
from tests.starting_points import StartingPoints

pytestmark = pytest.mark.dbt("fqn:*", "source:*")


def test_a_check_builds_only_what_the_draft_changes(projects: StartingPoints) -> None:
    repo, env = sample(projects)
    body = (repo / DAILY).read_text() + "-- Reviewed.\n"
    commit = commit_file(repo, DAILY, body, branch="draft")

    report = dbt_check.check(env, commit, "daily")

    meta = report.metadata()
    built = nodes_of(meta)
    assert "model.sample_client.fct_orders__daily" in built
    assert "model.sample_client.fct_orders__total" in built
    assert (
        "unit_test.sample_client.fct_orders__daily.fct_orders__daily_counts_non_test_orders_per_day"
        in built
    )
    assert not any(node.startswith("model.analytics_toolkit.") for node in built)
    assert meta["deferred_to"] == dg.MetadataValue.text("local")
    assert "local_check_daily_staging" not in schemas(repo.parent / "warehouse.duckdb")
    with duckdb.connect(str(repo.parent / "warehouse.duckdb"), read_only=True) as con:
        total = con.execute(
            "select order_count from local_check_daily_marts.fct_orders__total"
        ).fetchone()
    assert total == (3,)


def test_a_check_finds_what_a_draft_breaks_downstream(projects: StartingPoints) -> None:
    repo, env = sample(projects)
    # The unit test's days stay; every loaded order, in July, goes.
    where = "where not is_test and order_date < '2026-06-01'"
    body = (repo / DAILY).read_text().replace("where not is_test", where)
    commit = commit_file(repo, DAILY, body, branch="draft")

    with pytest.raises(dg.Failure, match="not_null_fct_orders__total") as failure:
        _ = dbt_check.check(env, commit, "broken")

    assert failure.value.metadata["deferred_to"] == dg.MetadataValue.text("local")


def test_a_check_runs_a_changed_unit_test(projects: StartingPoints) -> None:
    repo, env = sample(projects)
    yml = "transform/models/marts/_marts__models.yml"
    wrong = (repo / yml).read_text().replace("order_count: 2}", "order_count: 5}")
    commit = commit_file(repo, yml, wrong, branch="draft")

    with pytest.raises(dg.Failure, match="fct_orders__daily_counts_non_test"):
        _ = dbt_check.check(env, commit, "unit")


def test_a_check_leaves_nothing_of_an_earlier_check_of_its_name(
    projects: StartingPoints,
) -> None:
    repo, env = sample(projects)
    daily = (repo / DAILY).read_text()
    _ = commit_file(repo, DAILY, daily + "-- Reviewed.\n", branch="draft")
    _ = dbt_check.check(env, "draft", "again")
    _ = commit_file(repo, DAILY, daily)
    commit = commit_file(repo, TOTAL_PATH, TOTAL + "-- Reviewed.\n")

    report = dbt_check.check(env, commit, "again")

    assert report.metadata()["deferred_to"] == dg.MetadataValue.text("local")
    found = rows(
        repo.parent / "warehouse.duckdb",
        "select table_name from information_schema.tables "
        "where table_schema = 'local_check_again_marts'",
    )
    assert {str(name) for (name,) in found} == {"fct_orders__total"}
