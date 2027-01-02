import pytest

from analytics_client_config import ConfigError, Dbt, parse
from tests.test_config import MINIMAL


def test_full_refresh_is_opt_in_and_does_not_start_the_sensor() -> None:
    assert not parse(MINIMAL).dbt.full_refresh_after_history
    config = parse(MINIMAL + "dbt: {full_refresh_after_history: true}\n")
    assert config.dbt == Dbt(build_after_loads=False, full_refresh_after_history=True)
    with pytest.raises(ConfigError, match="full_refresh_after_history must be true"):
        _ = parse(MINIMAL + "dbt: {full_refresh_after_history: 1}\n")


def test_dropping_expired_checks_is_opt_in() -> None:
    assert not parse(MINIMAL).dbt.drop_expired_checks
    config = parse(MINIMAL + "dbt: {drop_expired_checks: true}\n")
    assert config.dbt == Dbt(build_after_loads=False, drop_expired_checks=True)


def test_build_after_loads_turns_on_automatic_builds() -> None:
    config = parse(MINIMAL + "dbt:\n  build_after_loads: true\n")

    assert config.dbt == Dbt(build_after_loads=True)


@pytest.mark.parametrize(
    ("extra", "message"),
    [
        ("dbt: {build_after_loads: sometimes}\n", r"build_after_loads must be true"),
        ("dbt: {schedule: daily}\n", r"dbt\.schedule is not a setting"),
        ("dbt: nightly\n", r"dbt must be a mapping"),
    ],
)
def test_invalid_dbt_settings_name_the_field(extra: str, message: str) -> None:
    with pytest.raises(ConfigError, match=message):
        _ = parse(MINIMAL + extra, "client.yaml")
