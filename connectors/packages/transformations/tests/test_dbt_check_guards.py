"""Regression guards for dbt_check and dbt_build migration and skip checks."""

from __future__ import annotations

import shutil
from collections.abc import Mapping
from pathlib import Path

import dagster as dg
import duckdb
import pytest
from dulwich import porcelain

from analytics_transformations.defs import dbt_check as module
from tests.client_files import write_client
from tests.client_repository import AUTHOR, DBT, mounted_env
from tests.model_build import rows
from tests.shopify_order_fixtures import GOOD_LINES, GOOD_ORDERS, write_raw

pytestmark = pytest.mark.dbt("fqn:*", "source:*")

SAMPLE_CLIENT = Path(__file__).parents[3] / "examples/sample-client/transform"


def _write_loaded(database: Path) -> None:
    write_raw(database, GOOD_ORDERS, GOOD_LINES)
    with duckdb.connect(str(database)) as con:
        _ = con.execute(
            "create table raw_shopify_orders.order_ids (shop_id text, order_id text)"
        )


def _sample_repository(tmp_path: Path, files: Mapping[str, str]) -> tuple[Path, str]:
    repo = tmp_path / "client"
    _ = shutil.copytree(SAMPLE_CLIENT, repo / "transform")
    _ = porcelain.init(str(repo))
    for rel, body in files.items():
        path = repo / rel
        if not body and path.exists():
            path.unlink()
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        _ = path.write_text(body)
    porcelain.add(str(repo), paths=[str(repo / "transform")])
    commit = porcelain.commit(
        str(repo), message=b"draft", author=AUTHOR, sign=False
    ).decode()
    return repo, commit


def _seed_stale_klaviyo_scratch(database: Path, name: str) -> None:
    ns = module.scratch_namespace({"ANALYTICS_ENVIRONMENT": "local"}, name)
    schema = f"{ns}_staging"
    with duckdb.connect(str(database)) as con:
        _ = con.execute(f"create schema if not exists {schema}")
        _ = con.execute(
            f"create or replace table {schema}.stg_klaviyo__events as "
            "select 'stale'::varchar as event_name"
        )


def test_check_rejects_client_model_on_skipped_staging_even_with_stale_scratch_view(
    tmp_path: Path,
) -> None:
    _write_loaded(tmp_path / "warehouse.duckdb")
    _seed_stale_klaviyo_scratch(tmp_path / "warehouse.duckdb", "stale_model")
    repo, commit = _sample_repository(
        tmp_path,
        {
            "transform/models/marts/fct_orders__daily.sql": "",
            "transform/models/marts/_marts__models.yml": (
                "version: 2\nmodels:\n  - name: fct_events\n"
                "    description: Client events.\n"
                "    config:\n      contract: {enforced: false}\n"
                "      meta:\n        grain: One row.\n        key: [event_name]\n"
                "    columns:\n      - name: event_name\n        data_type: text\n"
                "        description: Event name.\n"
                "        config: {meta: {pii: false}}\n"
                "        data_tests: [not_null, unique]\n"
            ),
            "transform/models/marts/fct_events.sql": (
                "select event_name "
                "from {{ ref('analytics_toolkit', 'stg_klaviyo__events') }}\n"
            ),
        },
    )
    env = {
        **mounted_env(tmp_path, repo),
        **write_client(tmp_path / "config", "shopify_orders", "klaviyo"),
        "ANALYTICS_TOOLKIT_DBT": str(DBT),
    }

    with pytest.raises(dg.Failure, match="model.sample_client.fct_events") as failure:
        _ = module.check(env, commit, "stale_model")

    assert failure.value.metadata["step"] == dg.MetadataValue.text("build")
    assert failure.value.metadata["nodes"] == dg.MetadataValue.json([])
    tables = failure.value.metadata["skipped_raw_tables"]
    models = failure.value.metadata["skipped_models"]
    assert isinstance(tables, dg.JsonMetadataValue) and tables.data
    assert isinstance(models, dg.JsonMetadataValue)
    assert "model.analytics_toolkit.stg_klaviyo__events" in (models.data or [])
    # A check that fails before it builds leaves the earlier one's relations.
    ns = module.scratch_namespace({"ANALYTICS_ENVIRONMENT": "local"}, "stale_model")
    stale = f"select event_name from {ns}_staging.stg_klaviyo__events"
    assert rows(tmp_path / "warehouse.duckdb", stale) == [("stale",)]


def test_check_rejects_client_test_depending_on_skipped_staging(
    tmp_path: Path,
) -> None:
    _write_loaded(tmp_path / "warehouse.duckdb")
    _seed_stale_klaviyo_scratch(tmp_path / "warehouse.duckdb", "stale_test")
    repo, commit = _sample_repository(
        tmp_path,
        {
            "transform/tests/assert_klaviyo_events.sql": (
                "select event_name "
                "from {{ ref('analytics_toolkit', 'stg_klaviyo__events') }}\n"
            ),
        },
    )
    env = {
        **mounted_env(tmp_path, repo),
        **write_client(tmp_path / "config", "shopify_orders", "klaviyo"),
        "ANALYTICS_TOOLKIT_DBT": str(DBT),
    }

    with pytest.raises(
        dg.Failure, match="test.sample_client.assert_klaviyo_events"
    ) as failure:
        _ = module.check(env, commit, "stale_test")

    assert failure.value.metadata["step"] == dg.MetadataValue.text("build")
    assert failure.value.metadata["nodes"] == dg.MetadataValue.json([])


def test_a_draft_that_calls_a_package_macro_which_writes_never_runs_it(
    tmp_path: Path,
) -> None:
    warehouse = tmp_path / "warehouse.duckdb"
    _write_loaded(warehouse)
    with duckdb.connect(str(warehouse)) as con:
        _ = con.execute("create schema people_read")
        _ = con.execute("create table people_read.orders as select 1 as id")
    mart = SAMPLE_CLIENT / "models/marts/fct_orders__daily.sql"
    packages = (SAMPLE_CLIENT / "packages.yml").read_text()
    repo, commit = _sample_repository(
        tmp_path,
        {
            "transform/packages.yml": f"{packages}  - local: hub\n",
            "transform/hub/dbt_project.yml": (
                "name: hub\nversion: 1.0.0\nconfig-version: 2\n"
            ),
            "transform/hub/macros/tidy.sql": (
                "{% macro tidy(name) %}"
                "{% do run_query('drop table ' ~ name) %}"
                "{% endmacro %}\n"
            ),
            "transform/models/marts/fct_orders__daily.sql": (
                "{{ hub.tidy('people_read.orders') }}\n" + mart.read_text()
            ),
        },
    )
    env = {
        **mounted_env(tmp_path, repo),
        **write_client(tmp_path / "config", "shopify_orders"),
        "ANALYTICS_TOOLKIT_DBT": str(DBT),
    }

    with pytest.raises(dg.Failure, match=r"hub\.tidy") as failure:
        _ = module.check(env, commit, "tidy")

    assert failure.value.metadata["step"] == dg.MetadataValue.text("rules")
    assert rows(warehouse, "select id from people_read.orders") == [(1,)]
