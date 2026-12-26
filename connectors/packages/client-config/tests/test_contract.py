"""What users of the toolkit may rely on in ``client.yaml``: every setting it
accepts, by the mapping that holds it.

The repository's ``contract.json`` records them (``scripts/contract.py``). After
a deliberate change, review the diff and regenerate with::

    UPDATE_CONTRACT=1 uv run pytest tests/test_contract.py
"""

import json
import subprocess
import sys
from pathlib import Path
from typing import cast

from analytics_client_config import (
    CADENCES,
    CONFIG_VARIABLE,
    CONNECTORS,
    DEFAULT_PATH,
    DEFAULT_REGISTRY,
    LANES,
    ROOT_SETTINGS,
    SOURCE_NAMES,
    VERSION,
    WAREHOUSES,
)
from analytics_client_config.platform import PLATFORM_SETTINGS
from analytics_client_config.schema import Schema, calendar_schema

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "contract.py"


def _index_block(path: str, block: Schema, found: dict[str, list[str]]) -> None:
    """Index declared properties, including table maps and metafield lists."""
    properties = cast(dict[str, Schema], block.get("properties", {}))
    if properties:
        found[path] = list(properties)
        for key, child in properties.items():
            _index_block(f"{path}.{key}", child, found)
    tables = block.get("additionalProperties")
    if isinstance(tables, dict):
        _index_block(f"{path}.<table>", cast(Schema, tables), found)
    items = block.get("items")
    if isinstance(items, dict):
        _index_block(f"{path}[]", cast(Schema, items), found)


def settings() -> dict[str, list[str]]:
    """Dipper discovers sources and their settings through this index."""
    found = {path: list(keys) for path, keys in PLATFORM_SETTINGS.items()}
    found[""] = list(ROOT_SETTINGS)
    found["sources"] = list(SOURCE_NAMES)
    for path, block in DEFAULT_REGISTRY.blocks.items():
        _index_block(path, block, found)
    return dict(sorted(found.items()))


def test_a_table_accepts_the_settings_of_a_windowed_table() -> None:
    assert settings()["sources.bigquery.<connection>.tables.<table>"] == [
        "window_column",
        "primary_key",
        "prune_deletes",
        "columns",
        "row_filter",
        "keep_history",
        "schedule",
        "verify_snapshot_size",
    ]
    assert settings()["sources.snowflake.<connection>.tables.<table>"] == [
        "window_column",
        "primary_key",
        "prune_deletes",
        "columns",
        "row_filter",
        "keep_history",
    ]


def test_every_setting_of_a_source_and_its_tables_has_a_description() -> None:
    """The contract tells whoever sets a source up what each setting is.
    ``schedule`` holds settings of its own."""
    missing: list[str] = []
    for path, block in DEFAULT_REGISTRY.blocks.items():
        source = cast(dict[str, Schema], block["properties"])
        tables = cast(Schema, source.get("tables", {}).get("additionalProperties", {}))
        listed = cast(dict[str, Schema], tables.get("properties", {}))
        for where, settings in ((path, source), (f"{path}.tables.<table>", listed)):
            missing += [
                f"{where}.{name}"
                for name, setting in settings.items()
                if name != "schedule" and not setting.get("description")
            ]
    assert missing == []


def test_the_contract_matches_the_code() -> None:
    record = {
        "version": VERSION,
        "path": {"variable": CONFIG_VARIABLE, "default": str(DEFAULT_PATH)},
        "warehouses": list(WAREHOUSES),
        "cadences": list(CADENCES),
        "calendar": calendar_schema(),
        "lanes": dict(sorted(LANES.items())),
        "connectors": dict(sorted(CONNECTORS.items())),
        "settings": settings(),
        "blocks": DEFAULT_REGISTRY.blocks,
    }
    held = subprocess.run(
        [sys.executable, str(SCRIPT)],
        input=json.dumps({"client_yaml": record}),
        text=True,
        capture_output=True,
        check=False,
    )
    assert held.returncode == 0, held.stderr


def test_settings_include_nested_schedules_and_audits() -> None:
    found = settings()
    for source in ("bigquery", "google_sheets"):
        path = f"sources.{source}.<connection>.tables.<table>.schedule"
        assert "refresh" in found[path]
    assert "daily" in found["sources.roster.schedule.audits"]
    assert "daily" in found["sources.bigquery.<connection>.schedule.audits"]
