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
from tests.client_files import write_client
from tests.client_repository import commit_file, kept_env, toolkit_repository
from tests.model_build import rows

pytestmark = [pytest.mark.dbt("fqn:*", "source:*"), pytest.mark.dbt_subprocess]


def test_history_reaches_old_rows_without_erasing_protected_history(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo = toolkit_repository(tmp_path)
    database = tmp_path / "warehouse.duckdb"
    # No missing sources: dbt ignores a default selector with explicit --exclude.
    env = {**kept_env(tmp_path, repo), **write_client(tmp_path)}
    config = Path(env["ANALYTICS_CLIENT_CONFIG"])
    _ = config.write_text(
        config.read_text() + "\ndbt: {full_refresh_after_history: true}\n"
    )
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
    with pytest.raises(dg.Failure, match="sales.*history_rebuildable"):
        job.execute_in_process(tags=tags)
    assert rows(database, "select n from local_staging.sales order by 1") == [
        (2,),
        (3,),
    ]
    sales = "transform/models/staging/sales.sql"
    _ = commit_file(
        repo,
        sales,
        "{{ config(meta={'history_rebuildable': true}) }}\n"
        + (repo / sales).read_text(),
    )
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

        # A skipped view can be rebuilt normally. A skipped incremental
        # model would miss the historical rows on an ordinary build.
        for kind in ("view", "incremental"):
            _ = commit_file(
                repo,
                "transform/models/staging/downstream.sql",
                "{{ config(meta={'history_rebuildable': true}) }}\n"
                "{{ config(materialized='" + kind + "') }}\n"
                "select * from {{ ref('sales') }}\n",
            )
            partial = job.execute_in_process(
                instance=instance, tags=tags, raise_on_error=False
            )
            assert not partial.success
            run = instance.get_run_by_id(partial.run_id)
            assert run
            assert (run.tags.get(HISTORY_WRITTEN) == run.run_id) == (kind == "view")

        # The project deliberately leaves downstream out. The test still
        # fails, but the one selected incremental model was refreshed.
        _ = commit_file(
            repo,
            "transform/selectors.yml",
            "selectors:\n  - name: orders\n    default: true\n"
            "    definition: {method: fqn, value: sales}\n",
        )
        selected = job.execute_in_process(
            instance=instance, tags=tags, raise_on_error=False
        )
        assert not selected.success
        run = instance.get_run_by_id(selected.run_id)
        assert run and run.tags.get(HISTORY_WRITTEN) == selected.run_id
