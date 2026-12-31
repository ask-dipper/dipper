"""Tests for the sim/client fixture repo and CLI LLM coworker/DM flags."""

from __future__ import annotations

from pathlib import Path

import pytest

from dipper_sim.cli import _build_parser, _resolve_brains
from dipper_sim.director import OpenAiCompatibleDirector, RuleBasedDirector
from dipper_sim.personas import OpenAiCompatibleCoworker, ScriptedCoworker


def test_sim_client_fixture_has_required_dipper_files() -> None:
    client_dir = Path(__file__).resolve().parents[1] / "client"
    assert (client_dir / "access.yaml").exists()
    assert (client_dir / "dipper.config.yaml").exists()
    assert (client_dir / "mcp.yaml").exists()
    assert (client_dir / "cube.js").exists()

    cubes_dir = client_dir / "model" / "cubes"
    for cube in ("coverage.yml", "orders.yml", "inventory.yml", "returns.yml", "klaviyo.yml"):
        assert (cubes_dir / cube).exists()

    mcp_text = (client_dir / "mcp.yaml").read_text(encoding="utf8")
    assert "https://klaviyo.sim.test/klaviyo/mcp" in mcp_text
    assert "https://erp.sim.test/erp/mcp" in mcp_text

    access_text = (client_dir / "access.yaml").read_text(encoding="utf8")
    for email in ("maya@acme.com", "ana@acme.com", "omar@acme.com", "sam@acme.com"):
        assert email in access_text


def test_cli_llm_brain_resolution(monkeypatch: pytest.MonkeyPatch) -> None:
    parser = _build_parser()
    args = parser.parse_args(
        [
            "pilot",
            "/tmp/run",
            "--live",
            "--dipper-dir",
            "/tmp/dipper",
            "--llm-base-url",
            "https://api.example.com/v1",
            "--llm-model",
            "test-model",
            "--llm-dm",
        ]
    )
    assert args.live is True
    assert args.llm_dm is True

    # Default (no LLM flags) -> scripted + rule-based
    brain, director = _resolve_brains(
        base_url=None, model=None, api_key_env="OPENAI_API_KEY", use_llm_dm=False
    )
    assert isinstance(brain, ScriptedCoworker)
    assert isinstance(director, RuleBasedDirector)

    # Missing API key fails loudly
    monkeypatch.delenv("TEST_SIM_KEY", raising=False)
    with pytest.raises(SystemExit, match="TEST_SIM_KEY"):
        _resolve_brains(
            base_url="https://api.example.com/v1",
            model="test-model",
            api_key_env="TEST_SIM_KEY",
            use_llm_dm=True,
        )

    # Valid env var constructs LLM coworker + LLM DM
    monkeypatch.setenv("TEST_SIM_KEY", "sk-test")
    brain2, director2 = _resolve_brains(
        base_url="https://api.example.com/v1",
        model="test-model",
        api_key_env="TEST_SIM_KEY",
        use_llm_dm=True,
    )
    assert isinstance(brain2, OpenAiCompatibleCoworker)
    assert isinstance(director2, OpenAiCompatibleDirector)
