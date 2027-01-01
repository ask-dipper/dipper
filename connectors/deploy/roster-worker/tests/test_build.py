"""The downstream build must opt in to the after-loads narrowing."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
import build

TOKEN = "a" * 32


def test_launch_asks_for_a_build_after_loads(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[dict] = []

    def graphql(_query: str, variables: dict) -> dict:
        sent.append(variables)
        return {"launchRun": {"run": {"runId": "run", "status": "QUEUED"}}}

    monkeypatch.setattr(build, "graphql", graphql)
    assert build.launch(TOKEN)["runId"] == "run"
    [variables] = sent
    tags = variables["params"]["executionMetadata"]["tags"]
    assert {t["key"]: t["value"] for t in tags} == {
        "analytics/dbos-request": TOKEN,
        # The same tag as the shared sensor. Without it dbt rebuilds every table.
        "analytics/after-loads": "roster_load",
    }
