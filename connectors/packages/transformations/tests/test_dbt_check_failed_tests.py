"""Checks and builds after a build that failed a test (ADR 0079)."""

from pathlib import Path

import dagster as dg
import pytest

from analytics_transformations.defs import dbt_build, dbt_check
from tests.client_repository import (
    commit_file,
)
from tests.dbt_check_builds import DAILY, TOTAL_PATH, failed_test

pytestmark = pytest.mark.dbt("fqn:*", "source:*")


def test_a_check_passes_beside_a_failed_test_it_does_not_read(tmp_path: Path) -> None:
    repo, env = failed_test(tmp_path)
    body = (repo / DAILY).read_text() + "-- Reviewed.\n"
    commit = commit_file(repo, DAILY, body, branch="draft")

    report = dbt_check.check(env, commit, "daily")

    assert report.deferred_to == "local"


def test_a_check_that_reads_what_failed_a_test_fails(tmp_path: Path) -> None:
    repo, env = failed_test(tmp_path)
    sql = (
        "select count(*) as order_count "
        "from {{ ref('analytics_toolkit', 'stg_shopify_orders__order_lines') }}\n"
    )
    commit = commit_file(repo, TOTAL_PATH, sql, branch="draft")

    with pytest.raises(dg.Failure, match="shopify_staged_lines_unique_line"):
        _ = dbt_check.check(env, commit, "lines")


def test_a_build_after_a_failed_test_builds_everything(tmp_path: Path) -> None:
    _, env = failed_test(tmp_path)

    with pytest.raises(dg.Failure, match="shopify_staged_lines_unique_line"):
        _ = dbt_build.build(env, by_sensor=True)
