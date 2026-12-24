from pathlib import Path

import pytest
from dagster import Definitions

import analytics_ingestion
from analytics_ingestion.definitions import defs
from tests.test_source_contract import SOURCE_JOBS

CHECKS = Path(__file__).parent / "client.yaml"


def test_installed_definitions_load(monkeypatch: pytest.MonkeyPatch) -> None:
    """The check configuration loads the jobs that need no source."""
    assert "site-packages" in Path(analytics_ingestion.__file__).parts
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(CHECKS))
    loaded = defs()
    Definitions.validate_loadable(loaded)
    assert {job.name for job in loaded.jobs or []} == {
        "source_table_drop",
        *SOURCE_JOBS,
        "raw_look",
        "scaffold_check",
        "source_drop",
        "source_history_trim",
    }
