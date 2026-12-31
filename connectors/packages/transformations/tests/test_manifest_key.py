"""Which dbt commands may share one parse of the project."""

from pathlib import Path

import pytest

from analytics_transformations.dbt_state import STATE_VARIABLE
from tests.client_repository import dbt_env
from tests.manifest_key import Key, manifest_key


def _project(folder: Path) -> Path:
    (folder / "models").mkdir(parents=True)
    _ = (folder / "dbt_project.yml").write_text("name: tiny\nprofile: analytics\n")
    _ = (folder / "models/one.sql").write_text("select 1 as id\n")
    return folder


def _key(project: Path, *arguments: str, **changed: str) -> Key | None:
    env = {**dbt_env(project.parent), **changed}
    return manifest_key(
        [*(arguments or ("build",)), "--project-dir", str(project)], env
    )


def test_commands_of_one_build_and_builds_of_equal_projects_share_a_parse(
    tmp_path: Path,
) -> None:
    first, second = _project(tmp_path / "a/project"), _project(tmp_path / "b/project")
    key = _key(first)

    assert key is not None
    assert _key(first, "run-operation", "a_macro", "--args", "{}") == key
    assert _key(first, "ls", "--select", "state:modified+", "--state", "x") == key
    assert _key(first, "build", "--defer", "--defer-state", "x") == key
    assert _key(second, **{STATE_VARIABLE: "elsewhere"}) == key


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("ANALYTICS_ENVIRONMENT", "ci"),
        ("ANALYTICS_ENABLED_SOURCES", "klaviyo"),
        ("DBT_NAMESPACE", "other"),
        ("DBT_TARGET", "snowflake"),
        ("DUCKDB_PATH", "/tmp/other.duckdb"),
        ("NOT_KNOWN_HERE", "1"),
    ],
)
def test_a_variable_that_may_change_the_parse_needs_its_own(
    tmp_path: Path, name: str, value: str
) -> None:
    project = _project(tmp_path / "project")

    assert _key(project, **{name: value}) != _key(project)


def test_an_option_that_may_change_the_parse_needs_its_own(tmp_path: Path) -> None:
    project = _project(tmp_path / "project")

    assert _key(project, "build", "--vars", "{a: 1}") != _key(project)
    assert _key(project, "build", "--full-refresh") != _key(project)
    assert _key(project, "deps") is None


@pytest.mark.parametrize("path", ["models/one.sql", "macros/m.sql", "packages.yml"])
def test_a_changed_or_new_project_file_needs_its_own_parse(
    tmp_path: Path, path: str
) -> None:
    project = _project(tmp_path / "project")
    before = _key(project)
    (project / path).parent.mkdir(exist_ok=True)
    _ = (project / path).write_text("select 2 as id\n")

    assert _key(project) != before


def test_a_project_with_seeds_shares_no_parse_with_a_copy(tmp_path: Path) -> None:
    """A seed's node names its project's folder, and dbt loads the file there."""
    first, second = _project(tmp_path / "a/project"), _project(tmp_path / "b/project")
    for project in (first, second):
        (project / "seeds").mkdir()
        _ = (project / "seeds/rates.csv").write_text("id\n1\n")

    assert _key(first) == _key(first, "ls")
    assert _key(first) != _key(second)
