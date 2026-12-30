import pytest

from analytics_client_config import ConfigError, Dbt, parse
from analytics_client_config.model_refresh import AfterLoads, ModelRefresh
from tests.test_config import MINIMAL


def test_builds_wait_for_a_person_by_default() -> None:
    assert parse(MINIMAL).dbt == Dbt(build_after_loads=False)


def test_full_refresh_is_opt_in_and_does_not_start_the_sensor() -> None:
    assert not parse(MINIMAL).dbt.full_refresh_after_history
    config = parse(MINIMAL + "dbt: {full_refresh_after_history: true}\n")
    assert config.dbt == Dbt(build_after_loads=False, full_refresh_after_history=True)
    with pytest.raises(ConfigError, match="full_refresh_after_history must be true"):
        _ = parse(MINIMAL + "dbt: {full_refresh_after_history: 1}\n")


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


def test_a_model_may_wait_for_the_loads_it_names() -> None:
    rule = "model_refresh: {fct: {after: [touch_load]}}"
    config = parse(MINIMAL + "dbt: {build_after_loads: true, " + rule + "}\n")
    assert config.dbt.model_refresh == {
        "fct": ModelRefresh(AfterLoads(("touch_load",)))
    }
    # A rule that no automatic build would read can't look active.
    with pytest.raises(ConfigError, match=r"model_refresh.*build_after_loads: true"):
        _ = parse(MINIMAL + "dbt: {" + rule + "}\n")
    age = "dbt: {model_refresh: {fct: {max_age_hours: 30}}}\n"
    assert parse(MINIMAL + age).dbt.model_refresh["fct"].max_age_hours == 30
