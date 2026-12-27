"""Exercise a real one-shot dbt build from its uncompiled graph, offline."""

import shutil
import sys
from pathlib import Path

import duckdb
import pytest

from analytics_transformations import build_from_parse, dbt_runs
from analytics_transformations.dbt_runs import Narrowing, Unloaded, Where
from analytics_transformations.manifest_values import mapping, read_json
from tests.client_repository import dbt_env
from tests.model_build import rows


def _project(path: Path) -> None:
    for part in ("models", "macros", "tests", "seeds"):
        (path / part).mkdir(parents=True)
    _ = (path / "dbt_project.yml").write_text("name: tiny\nprofile: analytics\n")
    _ = (path / "seeds/rates.csv").write_text("id,rate\n1,7\n")
    _ = (path / "macros/amount.sql").write_text(
        "{% macro amount() %} rate * 2 {% endmacro %}"
    )
    _ = (path / "models/inline_rate.sql").write_text(
        "{{ config(materialized='ephemeral') }}\nselect * from {{ ref('rates') }}"
    )
    _ = (path / "models/sales.sql").write_text(
        "{{ config(materialized='table') }}\n"
        "select {{ amount() }} as total, '{{ invocation_id }}' as run, "
        "{{ graph.nodes | length }} as graph_size from {{ ref('inline_rate') }}"
    )
    _ = (path / "tests/total.sql").write_text(
        "select * from {{ ref('sales') }} where total <> 14 or graph_size <> 4"
    )


@pytest.mark.dbt_subprocess
def test_reuse_builds_from_a_new_checkout_with_a_live_graph_and_invocation(
    tmp_path: Path,
) -> None:
    old = tmp_path / "old"
    _project(old)
    state = tmp_path / "state"
    env = {**dbt_env(tmp_path), "SNOWFLAKE_DBT_STATIC_PARSE": "1"}
    assert dbt_runs.parse_build(
        {**env, "DBT_PROJECT_DIR": str(old)}, Where(old, "local", state), verify=True
    )
    # No partial parser state, compiled artifacts or previous checkout survive.
    for file in state.iterdir():
        if file.name != "manifest.json":
            shutil.rmtree(file) if file.is_dir() else file.unlink()
    project = old.rename(tmp_path / "fresh")
    target = tmp_path / "run"
    env = {**dbt_env(tmp_path), "DBT_PROJECT_DIR": str(project)}
    selected = Narrowing(select=("+sales",), state=state, reuse_parse=True)
    dbt_runs.dbt_build(
        env, Where(project, "local", target), Unloaded(tracked=True), selected
    )
    assert not (target / "partial_parse.msgpack").exists()
    assert {node.node: node.status for node in dbt_runs.results(target)} == {
        "seed.tiny.rates": "success",
        "model.tiny.sales": "success",
        "test.tiny.total": "pass",
    }
    current = mapping(read_json(target / "run_results.json"))
    written = mapping(read_json(target / "manifest.json"))
    previous = mapping(read_json(state / "manifest.json"))
    fresh = mapping(current["metadata"])
    for field in ("invocation_id", "invocation_started_at"):
        assert mapping(written["metadata"])[field] == fresh[field]
        assert mapping(previous["metadata"])[field] != fresh[field]
    assert rows(tmp_path / "warehouse.duckdb", "select * from sales") == [
        (14, fresh["invocation_id"], 4)
    ]
    old_model = mapping(mapping(previous["nodes"])["model.tiny.sales"])
    assert "compiled_code" not in old_model


@pytest.mark.dbt_subprocess
@pytest.mark.parametrize("kind", ["tuple", "date", "datetime"])
def test_a_lossy_parse_cannot_qualify_for_reuse(tmp_path: Path, kind: str) -> None:
    project = tmp_path / "project"
    _project(project)
    if kind == "tuple":
        _ = (project / "models/input.sql").write_text(
            "{{ config(keys=('a', 'b')) }}\nselect 1 as n"
        )
    else:
        value = "2026-01-01" if kind == "date" else "2026-01-01 10:11:12"
        _ = (project / "macros/instant.sql").write_text(
            "{% test instant(model, ts) %} select '{{ ts }}' {% endtest %}"
        )
        _ = (project / "models/schema.yml").write_text(
            "version: 2\nmodels:\n  - name: sales\n    data_tests:\n"
            f"      - instant:\n          arguments:\n            ts: {value}\n"
        )
    env = {
        **dbt_env(tmp_path),
        "DBT_PROJECT_DIR": str(project),
        "SNOWFLAKE_DBT_STATIC_PARSE": "1",
    }
    target = tmp_path / "target"
    assert (
        dbt_runs.parse_build(env, Where(project, "local", target), verify=True) is False
    )
    assert (target / dbt_runs.PARSED_MANIFEST).is_file()


@pytest.mark.dbt_subprocess
def test_inline_unit_test_source_snapshot_and_data_test_survive_reuse(
    tmp_path: Path,
) -> None:
    project = tmp_path / "project"
    _project(project)
    with duckdb.connect(str(tmp_path / "warehouse.duckdb")) as db:
        _ = db.execute("create schema raw; create table raw.orders as select 4 as id")
    _ = (project / "models/doubled.sql").write_text(
        "select id * 2 as value from {{ source('shop', 'orders') }}"
    )
    _ = (project / "models/schema.yml").write_text(
        """version: 2
sources:
  - name: shop
    schema: raw
    tables: [{name: orders}]
models:
  - name: doubled
    columns:
      - name: value
        data_tests: [not_null]
unit_tests:
  - name: double_input
    model: doubled
    given:
      - input: source('shop', 'orders')
        rows: [{id: 2}]
    expect:
      rows: [{value: 4}]
"""
    )
    (project / "snapshots").mkdir()
    _ = (project / "snapshots/prices.sql").write_text(
        "{% snapshot prices %}\n"
        "{{ config(target_schema='history', unique_key='value', "
        "strategy='check', check_cols='all') }}\n"
        "select * from {{ ref('doubled') }}\n{% endsnapshot %}"
    )
    env = {**dbt_env(tmp_path), "DBT_PROJECT_DIR": str(project)}
    state, target = tmp_path / "state", tmp_path / "build"
    assert dbt_runs.parse_build(env, Where(project, "local", state), verify=True)
    narrowed = Narrowing(select=("doubled+",), state=state, reuse_parse=True)
    dbt_runs.dbt_build(
        env, Where(project, "local", target), Unloaded(tracked=True), narrowed
    )
    assert not (target / "partial_parse.msgpack").exists()
    results = dbt_runs.results(target)
    assert sorted((n.node.split(".")[0], n.status) for n in results) == [
        ("model", "success"),
        ("snapshot", "success"),
        ("test", "pass"),
        ("unit_test", "pass"),
    ]
    assert rows(tmp_path / "warehouse.duckdb", "select value from history.prices") == [
        (8,)
    ]


def test_a_bad_manifest_falls_back_before_starting_and_usage_errors_are_visible(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    bad = tmp_path / "manifest.json"
    _ = bad.write_text("{")
    args = ["dbt", str(bad), "--project-dir", str(tmp_path), "--unknown-flag"]
    monkeypatch.setattr(sys, "argv", args)
    with pytest.raises(SystemExit) as stopped:
        build_from_parse.main()
    assert stopped.value.code == 2
    error = capsys.readouterr().err
    assert "parsing again" in error
    assert "--unknown-flag" in error
