"""What a kept build is compared by beside what dbt compares (ADR 0079): a
change of any of it means a run reads no kept build."""

from pathlib import Path

import pytest

from analytics_transformations.dbt_runs import Where
from analytics_transformations.dbt_settings import UNCOMPARABLE, comparable, settings
from tests.client_repository import kept_env


def _project(tmp_path: Path) -> tuple[dict[str, str], Where]:
    env = kept_env(tmp_path, tmp_path)
    project = tmp_path / "project"
    project.mkdir()
    _ = (project / "dbt_project.yml").write_text("vars: {cutoff: 1}\n")
    return env, Where(project, "local", tmp_path / "target")


def _write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _ = path.write_text(content)


@pytest.mark.parametrize("name", ["dbt_project.yml", "vars.yml"])
def test_settings_change_with_project_vars(tmp_path: Path, name: str) -> None:
    env, where = _project(tmp_path)
    before = settings(env, where)

    _write(where.project / name, "vars: {cutoff: 2}\n")

    assert settings(env, where) != before


@pytest.mark.parametrize(
    "file", ["cutoff.sql", ".private/goal.SQL", "cutoff.sql.jinja2", "cutoff.sql.j2"]
)
def test_settings_change_with_a_variable_a_model_reads(
    tmp_path: Path, file: str
) -> None:
    env, where = _project(tmp_path)
    _write(
        where.project / "models" / file,
        "{% if execute %}select {{ env_var('ORDER_CUTOFF') }} as cutoff{% endif %}\n",
    )

    before = settings({**env, "ORDER_CUTOFF": "1"}, where)

    assert before["env_var"] != UNCOMPARABLE
    assert settings({**env, "ORDER_CUTOFF": "2"}, where) != before


@pytest.mark.parametrize("call", ["env_var(name)", "env_var('ORDER_' ~ name)"])
def test_settings_cannot_compare_a_variable_read_by_another_name(
    tmp_path: Path, call: str
) -> None:
    env, where = _project(tmp_path)
    _write(
        where.project / "macros/read.sql",
        f"{{% macro read(name) %}}{{{{ {call} }}}}{{% endmacro %}}\n",
    )

    assert settings(env, where)["env_var"] == UNCOMPARABLE


def test_settings_cannot_compare_a_client_model_that_reads_the_namespace(
    tmp_path: Path,
) -> None:
    env, where = _project(tmp_path)
    toolkit = tmp_path / "toolkit"
    _write(toolkit / "macros/schema.sql", "{{ env_var('DBT_NAMESPACE') }}\n")
    env = {**env, "ANALYTICS_TOOLKIT_DBT": str(toolkit)}
    assert settings(env, where)["env_var"] != UNCOMPARABLE

    _write(where.project / "models/where.sql", "{{ env_var('DBT_NAMESPACE') }}\n")

    assert settings(env, where)["env_var"] == UNCOMPARABLE


def test_refresh_does_not_invalidate_the_next_build_unless_sql_reads_the_flag(
    tmp_path: Path,
) -> None:
    env, where = _project(tmp_path)
    refresh = {**env, "DBT_FULL_REFRESH": "true"}
    assert settings(refresh, where) == settings(env, where)

    path = where.project / "models/cutoff.sql"
    _write(
        path,
        "-- Report status flags.\n"
        "{% if flags.WHICH == 'build' and not flags.EMPTY %}select 1{% endif %}\n"
        "{% macro render(flags='') %}{{ flags }}{% endmacro %}\n",
    )
    assert settings(refresh, where) == settings(env, where)

    _write(path, "select '{{ env_var('DBT_FULL_REFRESH', 'false') }}' as cutoff")
    assert settings(refresh, where) != settings(env, where)

    for flag in ("flags.FULL_REFRESH", "flags[name]", "should_full_refresh()"):
        _write(path, "select {{ " + flag + " }} as cutoff")
        assert settings(refresh, where) != settings(env, where)


@pytest.mark.parametrize(
    "expression",
    [
        "invocation_args_dict.full_refresh",
        "context['invocation_args_dict'].full_refresh",
        "context.invocation_args_dict.full_refresh",
        "context.flags[name]",
        "context['flags'][name]",
        "context[key]",
        "builtins['invocation_args_dict'].full_refresh",
        "builtins.get('invocation_args_dict').full_refresh",
        "builtins.invocation_args_dict.full_refresh",
        "builtins.flags[name]",
        "builtins['flags'][name]",
        "builtins[key]",
        "builtins",
        "'{{ invocation_args_dict.full_refresh }}'",
        "invocation_args_dict['full_refresh']",
        "invocation_args_dict.get('full_refresh', false)",
        "invocation_args_dict[key]",
        "invocation_args_dict.items()",
        "invocation_args_dict",
    ],
)
def test_refresh_also_compares_reads_of_dbt_arguments(
    tmp_path: Path, expression: str
) -> None:
    env, where = _project(tmp_path)
    refresh = {**env, "DBT_FULL_REFRESH": "true"}
    path = where.project / "macros/describe.sql"
    _write(
        path,
        "{% macro describe(flags='') %}"
        "{% set args = " + expression + " %}{{ args }}{% endmacro %}",
    )
    assert settings(refresh, where) != settings(env, where)


def test_macro_argument_does_not_hide_dbt_context(tmp_path: Path) -> None:
    env, where = _project(tmp_path)
    _write(
        where.project / "macros/describe.sql",
        "{% macro describe(invocation_args_dict) %}"
        "{{ context['invocation_args_dict'].full_refresh }}{% endmacro %}",
    )
    assert settings({**env, "DBT_FULL_REFRESH": "true"}, where) != settings(env, where)


def test_unrelated_dbt_arguments_do_not_invalidate_the_refresh(tmp_path: Path) -> None:
    env, where = _project(tmp_path)
    _write(
        where.project / "models/command.sql",
        "select '{{ invocation_args_dict.which }}', "
        "'{{ invocation_args_dict[\"threads\"] }}' "
        "from {{ builtins.ref('order_context') }}",
    )
    assert settings({**env, "DBT_FULL_REFRESH": "true"}, where) == settings(env, where)


@pytest.mark.parametrize(
    "hook",
    [
        (
            '{{ config(post_hook="{{ audit(" ~ name ~ '
            '", invocation_args_dict.full_refresh) }}") }}'
        ),
        (
            "{% set hook %}{% raw %}{{ audit(invocation_args_dict.full_refresh) }}"
            "{% endraw %}{% endset %}{{ config(post_hook=hook) }}"
        ),
    ],
)
@pytest.mark.parametrize("snapshot", [False, True])
def test_deferred_hook_can_read_refresh(
    tmp_path: Path, hook: str, snapshot: bool
) -> None:
    env, where = _project(tmp_path)
    sql = hook + "\nselect 1"
    if snapshot:
        sql = "{% snapshot log %}" + sql + "{% endsnapshot %}"
    _write(where.project / "audit.sql", sql)
    assert settings({**env, "DBT_FULL_REFRESH": "true"}, where) != settings(env, where)


@pytest.mark.parametrize("space", [r"\t", r"\n", r"\x20", r"\u0020"])
@pytest.mark.parametrize("path", ["models/audit.sql", "dbt_project.yml"])
def test_flag_after_escaped_whitespace(tmp_path: Path, path: str, space: str) -> None:
    env, where = _project(tmp_path)
    hook = "{{ audit(" + space + "invocation_args_dict.full_refresh) }}"
    body = (
        '{{ config(post_hook="' + hook + '") }} select 1'
        if path.endswith(".sql")
        else 'on-run-end: ["' + hook + '"]'
    )
    _write(where.project / path, body)
    assert settings({**env, "DBT_FULL_REFRESH": "true"}, where) != settings(env, where)


def test_snapshot_prose_does_not_count_as_access_to_context(tmp_path: Path) -> None:
    env, where = _project(tmp_path)
    path = where.project / "snapshots/state.sql"
    refresh = {**env, "DBT_FULL_REFRESH": "true"}
    body = "{% snapshot state %}\n-- Extra context columns\nselect 1\n{% endsnapshot %}"
    _write(path, body)
    assert settings(refresh, where) == settings(env, where)
    _write(path, body.replace("select 1", "select {{ context[key] }}"))
    assert settings(refresh, where) != settings(env, where)


def test_settings_change_with_the_profile(tmp_path: Path) -> None:
    env, where = _project(tmp_path)
    profiles = tmp_path / "profiles"
    env = {**env, "DBT_PROFILES_DIR": str(profiles)}
    _write(profiles / "profiles.yml", "local: {target: a}\n")
    before = settings(env, where)

    _write(profiles / "profiles.yml", "local: {target: b}\n")

    assert settings(env, where) != before


def test_settings_change_with_a_variable_the_profile_reads(tmp_path: Path) -> None:
    env, where = _project(tmp_path)
    profiles = tmp_path / "profiles"
    path = "local: {outputs: {dev: {path: \"{{ env_var('WAREHOUSE_PATH') }}\"}}}\n"
    _write(profiles / "profiles.yml", path)
    env = {**env, "DBT_PROFILES_DIR": str(profiles), "WAREHOUSE_PATH": "a.duckdb"}
    before = settings(env, where)

    assert settings({**env, "WAREHOUSE_PATH": "b.duckdb"}, where) != before


def test_an_unused_package_profile_cannot_prevent_reuse(tmp_path: Path) -> None:
    env, where = _project(tmp_path)
    unused = where.project / "dbt_packages/library/integration_tests/profiles.yml"
    _write(unused, "{{ env_var('DBT_ENV_SECRET_TEST_DATABASE') }}")
    assert comparable(settings(env, where))

    # The very same profile would still prevent reuse if actually selected.
    active = {**env, "DBT_PROFILES_DIR": str(unused.parent)}
    assert not comparable(settings(active, where))


def test_settings_cannot_compare_a_profile_that_reads_a_secret(
    tmp_path: Path,
) -> None:
    env, where = _project(tmp_path)
    profiles = tmp_path / "profiles"
    path = "{{ env_var('DBT_ENV_SECRET_PATH') }}"
    _write(
        profiles / "profiles.yml", f"local: {{outputs: {{dev: {{path: '{path}'}}}}}}\n"
    )

    found = settings({**env, "DBT_PROFILES_DIR": str(profiles)}, where)

    assert found["env_var"] == UNCOMPARABLE


def test_settings_change_with_a_dbt_flag_but_not_a_runs_folders(
    tmp_path: Path,
) -> None:
    env, where = _project(tmp_path)
    before = settings(env, where)

    assert settings({**env, "DBT_EMPTY": "true"}, where) != before
    assert settings({**env, "DBT_LOG_PATH": "/elsewhere"}, where) == before
    assert settings({**env, "DBT_NAMESPACE": "dev_draft"}, where) == before


@pytest.mark.parametrize(
    "name",
    ["DBT_WARN_ERROR", "DBT_ENGINE_WARN_ERROR_OPTIONS", "DBT_RESOURCE_TYPES"],
)
def test_settings_are_not_comparable_under_a_flag_no_narrowed_run_may_run_under(
    tmp_path: Path, name: str
) -> None:
    env, where = _project(tmp_path)
    assert comparable(settings(env, where))
    assert comparable(settings({**env, name: "false"}, where))

    assert not comparable(settings({**env, name: "true"}, where))


def test_settings_are_not_comparable_when_project_flags_fail_on_a_warning(
    tmp_path: Path,
) -> None:
    env, where = _project(tmp_path)

    _write(where.project / "dbt_project.yml", "flags: {warn_error: true}\n")

    assert not comparable(settings(env, where))


def test_settings_read_a_models_folder_named_target(tmp_path: Path) -> None:
    env, where = _project(tmp_path)
    _write(
        where.project / "models/target/goal.sql",
        "select {{ env_var('ORDER_GOAL') }} as goal\n",
    )
    _write(where.project / "target/run.sql", "{{ env_var(name) }}\n")

    before = settings({**env, "ORDER_GOAL": "1"}, where)

    assert before["env_var"] != UNCOMPARABLE
    assert settings({**env, "ORDER_GOAL": "2"}, where) != before
