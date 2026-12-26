"""Opt-in by destination, never by key or by the Slack switch."""

import pytest

from analytics_client_config import ConfigError, parse

BASE = """version: 1
client: fixture
reporting_time_zone: UTC
warehouse: ducklake
"""
TEAM = "11111111-2222-4333-8444-555555555555"


@pytest.mark.parametrize("slack", ["", "  slack: {}\n"])
def test_linear_is_independent(slack: str) -> None:
    body = BASE + "alerts:\n" + slack
    before = parse(body).alerts
    assert before.linear_team_id is None
    after = parse(body + f"  linear: {{team_id: {TEAM}}}\n").alerts
    assert after.linear_team_id == TEAM
    assert after.slack == before.slack


@pytest.mark.parametrize("setting", ["team_id: team", "key: hidden", "url: invalid"])
def test_only_a_team_uuid_is_allowed(setting: str) -> None:
    with pytest.raises(ConfigError, match=r"alerts\.linear\."):
        parse(BASE + f"alerts:\n  linear: {{{setting}}}\n")
