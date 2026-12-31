"""What the tests of checks beside the last successful build share: the sample
client, built once, and what a check built of it."""

import shutil
from collections.abc import Mapping
from pathlib import Path

import dagster as dg
import pytest
from dulwich import porcelain

from analytics_transformations.defs import dbt_build
from analytics_transformations.manifest_values import mapping, sequence, text
from tests.client_files import write_client
from tests.client_repository import (
    AUTHOR,
    DBT,
    kept_env,
)
from tests.model_build import rows
from tests.shopify_order_fixtures import GOOD_LINES, GOOD_ORDERS, write_raw
from tests.starting_points import Env, StartingPoints

SAMPLE_CLIENT = Path(__file__).parents[3] / "examples/sample-client/transform"


WEEKLY_YAML = """
  - name: fct_orders__total
    description: Non-test Shopify orders in all.
    config:
      contract: {enforced: false}
      meta:
        grain: One row
        key: [order_count]
    columns:
      - name: order_count
        data_type: bigint
        description: Non-test Shopify orders.
        config: {meta: {pii: false}}
        data_tests: [not_null, unique]
"""
TOTAL = "select sum(order_count) as order_count from {{ ref('fct_orders__daily') }}\n"
DAILY = "transform/models/marts/fct_orders__daily.sql"
TOTAL_PATH = "transform/models/marts/fct_orders__total.sql"
EVENTS = "model.analytics_toolkit.stg_klaviyo__events"


def _sample(_projects: StartingPoints, tmp_path: Path) -> Env:
    repo = tmp_path / "client"
    _ = shutil.copytree(SAMPLE_CLIENT, repo / "transform")
    yml = repo / "transform/models/marts/_marts__models.yml"
    head, unit_tests = yml.read_text().split("\nunit_tests:", 1)
    _ = yml.write_text(
        head.rstrip() + "\n" + WEEKLY_YAML + "\nunit_tests:" + unit_tests
    )
    _ = (repo / TOTAL_PATH).write_text(TOTAL)
    _ = porcelain.init(str(repo))
    porcelain.add(str(repo), paths=[str(repo / "transform")])
    _ = porcelain.commit(str(repo), message=b"project", author=AUTHOR, sign=False)
    write_raw(tmp_path / "warehouse.duckdb", GOOD_ORDERS, GOOD_LINES)
    env = {
        **kept_env(tmp_path, repo),
        **write_client(tmp_path / "config", "shopify_orders"),
        "ANALYTICS_TOOLKIT_DBT": str(DBT),
    }
    _ = dbt_build.build(env)
    return env


def sample(projects: StartingPoints) -> tuple[Path, Env]:
    """The sample client with a second mart that reads the first, built once."""
    folder, env = projects.copy(_sample)
    return folder / "client", env


def nodes_of(metadata: Mapping[str, object]) -> set[str]:
    nodes = metadata["nodes"]
    assert isinstance(nodes, dg.JsonMetadataValue)
    return {text(mapping(node)["node"]) for node in sequence(nodes.data)}


def schemas(database: Path) -> set[str]:
    found = rows(database, "select schema_name from duckdb_schemas()")
    return {str(name) for (name,) in found}


def _failed_test(projects: StartingPoints, tmp_path: Path) -> Env:
    _, env = projects.copy(_sample)
    database = tmp_path / "warehouse.duckdb"
    database.unlink()
    write_raw(database, GOOD_ORDERS, [*GOOD_LINES, GOOD_LINES[0]])
    with pytest.raises(dg.Failure, match="shopify_staged_lines_unique_line"):
        _ = dbt_build.build(env)
    return env


def failed_test(projects: StartingPoints) -> tuple[Path, Env]:
    """The sample client after a build that failed only the test of order lines,
    which no other model reads: one line was loaded twice."""
    folder, env = projects.copy(_failed_test)
    return folder / "client", env
