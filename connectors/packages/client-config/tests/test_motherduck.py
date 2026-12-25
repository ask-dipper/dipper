"""``warehouse: motherduck`` in client.yaml (ADR 0096, ADR 0105)."""

from analytics_client_config import DuckLakeSettings, parse
from tests.test_config import MINIMAL

MOTHERDUCK = MINIMAL.replace("warehouse: ducklake", "warehouse: motherduck")


def test_motherduck_is_a_warehouse() -> None:
    config = parse(MOTHERDUCK)
    assert config.warehouse == "motherduck"


def test_motherduck_keeps_a_week_of_time_travel_as_a_ducklake_does() -> None:
    assert parse(MOTHERDUCK).ducklake == DuckLakeSettings(time_travel_days=7)


def test_a_motherduck_client_names_how_many_days_it_keeps() -> None:
    config = parse(MOTHERDUCK + "ducklake: {time_travel_days: 30}\n")
    assert config.ducklake == DuckLakeSettings(time_travel_days=30)
