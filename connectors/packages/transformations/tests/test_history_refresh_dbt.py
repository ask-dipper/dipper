"""Exercise the history setting with dbt's real build flags and incremental logic."""

from pathlib import Path

import dagster as dg
import duckdb
import pytest
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    HISTORY_REFRESH,
    HISTORY_WRITTEN,
)

from analytics_transformations.defs import dbt_build
from tests.client_files import CHECK_CLIENT
from tests.client_repository import commit_file, kept_env, toolkit_repository
from tests.model_build import rows
from tests.shopify_order_fixtures import GOOD_LINES, GOOD_ORDERS, write_raw

pytestmark = [pytest.mark.dbt("fqn:*", "source:*"), pytest.mark.dbt_subprocess]


def test_history_reaches_old_rows_without_erasing_protected_history(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo = toolkit_repository(tmp_path)
    database = tmp_path / "warehouse.duckdb"
    write_raw(database, GOOD_ORDERS, GOOD_LINES)
    config = tmp_path / "client.yaml"
    _ = config.write_text(
        CHECK_CLIENT.read_text() + "\ndbt: {full_refresh_after_history: true}\n"
    )
    env = {**kept_env(tmp_path, repo), "ANALYTICS_CLIENT_CONFIG": str(config)}
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    for model, protection in [("sales", ""), ("archive", ", full_refresh=false")]:
        _ = commit_file(
            repo,
            f"transform/models/staging/{model}.sql",
            "{{ config(materialized='incremental'" + protection + ") }}\n"
            "select n from main.observations\n"
            "{% if is_incremental() %} where n > (select max(n) from {{ this }})"
            " {% endif %}\n",
        )
    with duckdb.connect(str(database)) as con:
        _ = con.execute("create table observations as select 2 as n")
    _ = dbt_build.build(env)
    with duckdb.connect(str(database)) as con:
        _ = con.execute("insert into observations values (1), (3)")
        _ = con.execute("insert into local_staging.archive values (-1)")
    _ = dbt_build.build(env)
    assert rows(database, "select n from local_staging.sales order by 1") == [
        (2,),
        (3,),
    ]

    job = dbt_build.build_definitions(
        True, full_refresh_after_history=True
    ).resolve_job_def("dbt_build")
    tags = {AFTER_LOADS: "orders_load", **HISTORY_REFRESH}
    assert job.execute_in_process(tags=tags).success

    assert rows(database, "select n from local_staging.sales order by 1") == [
        (1,),
        (2,),
        (3,),
    ]
    assert rows(database, "select n from local_staging.archive order by 1") == [
        (-1,),
        (2,),
        (3,),
    ]

    # A data test can fail after every relation has been written. This is
    # still a failed run, but it does not need another full refresh.
    _ = commit_file(
        repo,
        "transform/tests/reject_sales.sql",
        "select * from {{ ref('sales') }} where n = 1\n",
    )
    with dg.instance_for_test() as instance:
        failed = job.execute_in_process(
            instance=instance, tags=tags, raise_on_error=False
        )
        assert not failed.success
        run = instance.get_run_by_id(failed.run_id)
        assert run and run.tags.get(HISTORY_WRITTEN) == failed.run_id

        # The same test blocks a downstream relation on the next refresh.
        # A partial rewrite must still require recovery.
        _ = commit_file(
            repo,
            "transform/models/staging/downstream.sql",
            "select * from {{ ref('sales') }}\n",
        )
        partial = job.execute_in_process(
            instance=instance, tags=tags, raise_on_error=False
        )
        assert not partial.success
        run = instance.get_run_by_id(partial.run_id)
        assert run and HISTORY_WRITTEN not in run.tags
