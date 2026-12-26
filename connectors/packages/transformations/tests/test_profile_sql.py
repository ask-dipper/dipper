"""dbt builds on a newer DuckDB than loads and Cube use; its work must suit them."""

from pathlib import Path
from typing import cast

import duckdb
import pytest
import yaml

from analytics_transformations.manifest_values import mapping

PROFILES = Path(__file__).parents[1] / "dbt/profiles.yml"
pytestmark = pytest.mark.dbt(files=("dbt/profiles.yml",))


def _output(target: str) -> dict[str, object]:
    profiles = mapping(cast(object, yaml.safe_load(PROFILES.read_text())))
    return mapping(mapping(mapping(profiles["analytics"])["outputs"])[target])


@pytest.mark.parametrize("target", ["local", "ducklake", "motherduck"])
def test_models_keep_the_meaning_cube_gives_their_sql(target: str) -> None:
    with duckdb.connect() as conn:
        for name, value in mapping(_output(target)["settings"]).items():
            if not name.startswith("ducklake_"):
                _ = conn.execute(f"SET {name} = '{value}'")
        row = conn.execute(
            "SELECT 'abc' ~ 'b', 1 // 0, 1 % 0, list_transform([1], x -> x + 1)"
        ).fetchone()
    assert row == (False, None, None, [2])


def test_loads_can_open_the_local_warehouse_file(tmp_path: Path) -> None:
    [(name, value)] = mapping(_output("local")["config_options"]).items()
    assert isinstance(value, str)
    with duckdb.connect(tmp_path / "warehouse.duckdb", config={name: value}) as conn:
        row = conn.execute(
            "SELECT tags['storage_version'] FROM duckdb_databases() "
            "WHERE path IS NOT NULL"
        ).fetchone()
    assert row == ("v1.5.0+",)
