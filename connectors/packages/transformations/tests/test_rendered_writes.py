"""What a node may do as dbt renders it: read the warehouse, never write to it."""

import os
import subprocess
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import cast

import pytest

from analytics_transformations.manifest_values import read_json
from analytics_transformations.rendered_writes import RULE, rendered_write_problems

# A synthetic project; the profile names the targets clients run on.
pytestmark = pytest.mark.dbt(files=("dbt/profiles.yml",))
ROOT = Path(__file__).parents[1]

PACKAGE = """
{% macro tidy(name) %}{% do run_query('drop table ' ~ name) %}{% endmacro %}
{% macro tidy_quietly(name) %}{{ hub._pick(name) }}{% endmacro %}
{% macro _pick(name) %}{{ adapter.dispatch('clear', 'hub')(name) }}{% endmacro %}
{% macro default__clear(name) %}{{ adapter.drop_relation(name) }}{% endmacro %}
{% macro run_it(sql) %}
  {% call statement('x', fetch_result=true) %}{{ sql }}{% endcall %}
{% endmacro %}
{% macro by_name(name) %}{{ context[name]() }}{% endmacro %}
{% macro aliased() %}{% set go = run_query %}{% do go('select 1') %}{% endmacro %}
{% macro renders(jinja) %}{{ render(jinja) }}{% endmacro %}
{% macro hooks() %}{{ config(post_hook='drop table x') }}{% endmacro %}
{% macro second() %}{% do run_query('select 1; drop table x') %}{% endmacro %}
{% macro changes() %}
  {% do run_query('with a as (select 1) delete from x using a') %}
{% endmacro %}
{% macro either(drop) %}
  {% if drop %}{% set sql = 'drop table x' %}
  {% else %}{% set sql = 'select 1' %}{% endif %}
  {% do run_query(sql) %}
{% endmacro %}
{% macro values_of(relation, column) %}
  {% if not execute %}{{ return([]) }}{% endif %}
  {% call statement('values', fetch_result=true) %}
    {% if relation is none %}
      {{ exceptions.raise_compiler_error('no relation') }}
    {% else %}
      -- the values; each once
      select distinct {{ column }} from {{ relation }}
    {% endif %}
  {% endcall %}
  {{ return(load_result('values')['data']) }}
{% endmacro %}
{% macro latest(relation) %}
  {% set sql %} select max(id) from {{ relation }} {% endset %}
  {{ return(run_query(sql)) }}
{% endmacro %}
{% macro tables() %}
  {% call statement('t', fetch_result=true) %}{{ hub.tables_sql() }}{% endcall %}
{% endmacro %}
{% macro tables_sql() %}
  {{ return(adapter.dispatch('tables_sql', 'hub')()) }}
{% endmacro %}
{% macro default__tables_sql() %}select 1 as n{% endmacro %}
{% macro columns_of(relation) %}
  {{ return(adapter.get_columns_in_relation(relation)) }}
{% endmacro %}
{% test hub_check(model, sql) %}select 1 where {{ sql }}{% endtest %}
{% materialization odd, default %}
  {{ return({'relations': []}) }}
{% endmaterialization %}
"""

REFUSED = {
    "drops": ("{{ hub.tidy('x') }}", "calls hub.tidy, which runs SQL that may write"),
    "dispatches": (
        "{{ hub.tidy_quietly('x') }}",
        "hub.default__clear, which calls adapter.drop_relation",
    ),
    "through_own": ("{{ own('x') }}", "calls project.own, which leads to hub.tidy"),
    "given_sql": ("{{ hub.run_it('select 1') }}", "calls hub.run_it"),
    "by_context": ("{{ hub.by_name('x') }}", "uses context in a way nobody can"),
    "by_alias": ("{{ hub.aliased() }}", "uses run_query in a way nobody can"),
    "by_render": ("{{ hub.renders('x') }}", "uses render in a way nobody can"),
    "by_package": ("{% set p = hub %}{{ p.tidy('x') }}", "uses hub in a way nobody"),
    "by_attr": ("{{ hub | attr('tidy') }}", "picks a method by a name"),
    "by_builtins": ("{{ builtins['x'] }}", "uses builtins in a way nobody can"),
    "adds_hook": ("{{ hub.hooks() }}", "calls hub.hooks, which sets a hook"),
    "two_statements": ("{{ hub.second() }}", "calls hub.second"),
    "with_delete": ("{{ hub.changes() }}", "calls hub.changes"),
    "either_way": ("{{ hub.either(true) }}", "calls hub.either"),
    "own_adapter": ("{{ adapter.execute('drop table x') }}", "calls adapter.execute"),
    "own_query": ("{% do run_query('drop table x') %}", "runs SQL that may write"),
    "dbt_macro": ("{{ dbt.truncate_relation(this) }}", "calls dbt.truncate_relation"),
    "dbt_version": ("{{ dbt.default__drop_schema(this) }}", "default__drop_schema"),
    "odd_kind": ("{{ config(materialized='odd') }}", "as odd, which hub defines"),
}
ALLOWED = {
    "plain": "{{ config(materialized='table') }}",
    "reads_values": "{% set v = hub.values_of(this, 'n') %}",
    "reads_latest": "{% set v = hub.latest(this) %}",
    "reads_tables": "{% set v = hub.tables() %}",
    "reads_columns": "{% set v = hub.columns_of(this) %}",
    "own_select": "{% set v = run_query('select max(n) from ' ~ this) %}",
    "own_show": "{% set v = run_query('show tables') %}",
    "increments": "{% if is_incremental() %}{% endif %}",
    "dates": "{% set v = dbt.date_trunc('day', dbt.current_timestamp()) %}",
    "loads": "{% set v = load_relation(this) %}",
    "spine": "{% set v = dbt.get_intervals_between('a', 'b', 'day') %}",
}
SCHEMA = """
models:
  - name: plain
    columns:
      - name: n
        data_tests:
          - not_null
          - accepted_values: {arguments: {values: [1]}}
    data_tests:
      - hub.hub_check:
          name: argument_drops
          arguments: {sql: "{{ hub.tidy('x') }}"}
"""


def _write(root: Path, files: Mapping[str, str]) -> None:
    for name, body in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        _ = path.write_text(body)


def _parse(root: Path, target: str, files: Mapping[str, str]) -> object:
    config = "version: 1.0.0\nconfig-version: 2\n"
    project = root / "project"
    _write(
        project,
        {
            "dbt_project.yml": f"name: project\nprofile: analytics\n{config}",
            "packages.yml": "packages:\n  - local: hub\n",
            "hub/dbt_project.yml": f"name: hub\n{config}",
            "hub/macros/all.sql": PACKAGE,
            "macros/own.sql": "{% macro own(x) %}{{ hub.tidy(x) }}{% endmacro %}",
            **files,
        },
    )
    env = dict(os.environ) | {
        "DBT_TARGET": target,
        "DUCKDB_PATH": str(root / "warehouse.duckdb"),
        "SNOWFLAKE_ACCOUNT": "none",
        "SNOWFLAKE_USER": "none",
        "SNOWFLAKE_DATABASE": "none",
        "SNOWFLAKE_SCHEMA": "none",
    }
    dbt = str(Path(sys.executable).with_name("dbt"))
    where = ["--project-dir", str(project), "--profiles-dir", str(ROOT / "dbt")]
    for command in (["deps"], ["parse", "--target-path", str(root / "target")]):
        _ = subprocess.run([dbt, *command, *where], env=env, check=True, timeout=120)
    return read_json(root / "target" / "manifest.json")


def _said(manifest: object) -> dict[str, str]:
    problems = rendered_write_problems(manifest)
    assert {problem.rule for problem in problems} <= {RULE}
    said: dict[str, str] = {}
    for problem in problems:
        said[problem.node] = said.get(problem.node, "") + problem.message
    return said


@pytest.fixture(scope="module", params=["local", "snowflake"])
def said(
    request: pytest.FixtureRequest, tmp_path_factory: pytest.TempPathFactory
) -> dict[str, str]:
    target = cast(str, request.param)
    # dbt lists no macro called where only a build reaches it, so hide each there.
    hidden = {
        name: found if "config(" in found else f"{{% if execute %}}{found}{{% endif %}}"
        for name, (found, _) in REFUSED.items()
    }
    jinja = hidden | ALLOWED
    models = {
        f"models/{name}.sql": f"{found}\nselect 1 as n\n"
        for name, found in jinja.items()
    }
    files = {**models, "models/schema.yml": SCHEMA}
    return _said(_parse(tmp_path_factory.mktemp(target), target, files))


@pytest.mark.parametrize("name", REFUSED)
def test_a_model_that_could_write_as_it_renders_is_refused(
    said: dict[str, str], name: str
) -> None:
    assert REFUSED[name][1] in said[f"model.project.{name}"]


def test_what_only_reads_or_returns_text_passes(said: dict[str, str]) -> None:
    refused = {f"model.project.{name}" for name in REFUSED}
    # A test's argument is Jinja too; every other test and model passes.
    [test] = [id_ for id_ in said if id_ not in refused]
    assert test.startswith("test.project.argument_drops")
    assert "calls hub.tidy" in said[test]


def test_only_the_project_and_the_toolkit_may_declare_hooks(tmp_path: Path) -> None:
    hooks = "name: hub\nversion: 1.0.0\nconfig-version: 2\n"
    ours = "name: project\nprofile: analytics\nversion: 1.0.0\nconfig-version: 2\n"
    manifest = _parse(
        tmp_path,
        "local",
        {
            "hub/dbt_project.yml": f"{hooks}on-run-end: [\"{{{{ log('x') }}}}\"]\n",
            "dbt_project.yml": ours
            + "on-run-start:\n"
            + "  - create table if not exists runs (id int)\n"
            + "  - \"{{ hub.tidy('named') }}\"\n"
            + "  - \"{{ own('hidden') }}\"\n"
            + 'models: {project: {+post-hook: "drop table if exists x"}}\n',
            "hub/models/hub_model.sql": (
                "{{ config(pre_hook='drop table x') }} select 1 as n"
            ),
            "models/plain.sql": "select 1 as n",
        },
    )

    assert {id_: message.split(";")[0] for id_, message in _said(manifest).items()} == {
        "model.hub.hub_model": (
            "hub_model is a hook or has one, which hub runs as it likes"
        ),
        "operation.hub.hub-on-run-end-0": (
            "hub-on-run-end-0 is a hook or has one, which hub runs as it likes"
        ),
        "operation.project.project-on-run-start-2": (
            "project-on-run-start-2 calls project.own, which leads to hub.tidy, "
            "which runs SQL that may write"
        ),
    }


def test_only_duckdb_has_external_models_and_they_are_refused(tmp_path: Path) -> None:
    sql = "{{ config(materialized='external') }} select 1 as n"

    said = _said(_parse(tmp_path, "local", {"models/elsewhere.sql": sql}))

    assert "writes a file anywhere" in said["model.project.elsewhere"]
