"""An Acme build publishes only the inputs it actually started with."""

import shutil
from typing import TYPE_CHECKING

import dbt_build
import pytest
from acme_seed.load import open_warehouse
from dbt.cli.exceptions import ResultExit

if TYPE_CHECKING:
    from pathlib import Path


def test_only_a_full_success_publishes_captured_inputs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Two inputs advance before failure, then again after reading but before publish."""
    project = tmp_path / "transform"
    marts = project / "models" / "marts"
    marts.mkdir(parents=True)
    for name in ("profiles.yml", "dbt_project.yml"):
        shutil.copyfile(dbt_build.PROJECT / name, project / name)
    shutil.copytree(dbt_build.PROJECT / "macros", project / "macros")
    monkeypatch.setattr(dbt_build, "PROJECT", project)
    lake = tmp_path / "lake"
    target = tmp_path / "target"
    model = marts / "orders.sql"
    sql = "select sum(amount) as total from lake.main.raw_orders"
    model.write_text(sql)
    with open_warehouse(lake) as conn:
        conn.execute("create schema pipelines")
        conn.execute(
            "create table pipelines.coverage as select * from (values "
            "('orders',timestamptz '2026-11-15 09:00:00+00'),"
            "('refunds',timestamptz '2026-11-15 08:40:00+00')) as t(source,complete_until)"
        )
        conn.execute("create table raw_orders as select 12 as amount")

    def published() -> tuple[object, ...] | None:
        with open_warehouse(lake) as conn:
            return conn.execute(
                "select total, strftime(timezone('UTC',min(complete_until)),'%H:%M') "
                "from marts.orders cross join main.report_coverage group by total"
            ).fetchone()

    dbt_build.build_models(lake, target)
    assert published() == (12, "08:40")
    with open_warehouse(lake) as conn:
        conn.execute("insert into raw_orders values (9)")
        conn.execute(
            "update pipelines.coverage set complete_until=case when source='orders' then "
            "timestamptz '2026-11-15 10:00:00+00' else timestamptz '2026-11-15 09:50:00+00' end"
        )
    assert published() == (12, "08:40")
    # Dipper Connectors' dbt_check can build every model, but only into scratch.
    with monkeypatch.context() as scratch:
        scratch.setenv("DBT_NAMESPACE", "local_check_draft")
        model.write_text("{{ config(schema='local_check_draft_marts') }} " + sql)
        dbt_build.build_models(lake, target)
    assert published() == (12, "08:40")
    with open_warehouse(lake) as conn:
        assert conn.execute("select total from local_check_draft_marts.orders").fetchone() == (21,)
        assert conn.execute(
            "select min(strftime(timezone('UTC',complete_until),'%H:%M')) from main.build_inputs"
        ).fetchone() == ("08:40",)
    model.write_text("select nonexistent_column from lake.main.raw_orders")
    with pytest.raises(ResultExit):
        dbt_build.build_models(lake, target)
    assert published() == (12, "08:40")
    # A deterministic interleaving: another raw update after reading, before the build ends.
    model.write_text(
        """{{ config(post_hook="update lake.pipelines.coverage
             set complete_until = complete_until + interval '1 hour'") }}
        select sum(amount) as total from lake.main.raw_orders
        """
    )
    dbt_build.build_models(lake, target)
    assert published() == (21, "09:50")
