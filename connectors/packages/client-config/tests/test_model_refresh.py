"""``dbt.model_refresh``: which entries client.yaml takes, and that the schema
published for tools agrees (ADR 0123)."""

from datetime import time

import pytest
from jsonschema import Draft202012Validator, ValidationError, validate

from analytics_client_config import ConfigError
from analytics_client_config.model_refresh import (
    AfterLoads,
    AtTime,
    ModelRefresh,
    model_refresh,
    model_refresh_schema,
)
from analytics_client_config.reader import Reader

TAKEN: dict[str, tuple[dict[str, object], ModelRefresh]] = {
    "after one load": (
        {"after": ["touchpoints_load"]},
        ModelRefresh(AfterLoads(("touchpoints_load",))),
    ),
    "after several": (
        {"after": ["touchpoints_load", "spend_load"], "max_age_hours": 30},
        ModelRefresh(AfterLoads(("touchpoints_load", "spend_load")), 30),
    ),
    "at a time": ({"at": "06:00"}, ModelRefresh(AtTime(time(6)))),
    "at a time on some days": (
        {"at": "06:00", "weekdays": [5, 1], "reread_days": 4},
        ModelRefresh(AtTime(time(6), (1, 5)), None, 4),
    ),
    "automatic with an age": ({"max_age_hours": 2}, ModelRefresh(None, 2)),
}
REFUSED: dict[str, tuple[object, str]] = {
    "empty": ({}, "needs after, at or max_age_hours"),
    "unknown setting": ({"every": "day"}, r"every is not a setting"),
    "both triggers": ({"after": ["a_load"], "at": "06:00"}, "not both"),
    "no loads": ({"after": []}, "needs 1 to 32 loads"),
    "a load twice": ({"after": ["a_load", "a_load"]}, "distinct load job names"),
    "not a list": ({"after": "a_load"}, "must be a list"),
    "not a job name": ({"after": ["a load"]}, "distinct load job names"),
    "an unquoted time": ({"at": 360}, "quoted time of day"),
    "no such time": ({"at": "24:00"}, "at must match"),
    "days without a time": ({"weekdays": [1], "max_age_hours": 2}, "needs at"),
    "no such day": ({"at": "06:00", "weekdays": [0]}, "1 \\(Monday\\) to 7"),
    "no days": ({"at": "06:00", "weekdays": []}, "1 \\(Monday\\) to 7"),
    "a day twice": ({"at": "06:00", "weekdays": [1, 1]}, "distinct days"),
    "no age": ({"at": "06:00", "max_age_hours": 0}, "at least 1"),
    "too great an age": ({"max_age_hours": 9000}, "at most 8784"),
    "days to reread alone": ({"reread_days": 3}, "needs after or at"),
}


def fits(entry: object) -> bool:
    try:
        validate(entry, model_refresh_schema(), cls=Draft202012Validator)
    except ValidationError:
        return False
    return True


def read(entry: object) -> ModelRefresh:
    return model_refresh(Reader("client.yaml", "dbt.model_refresh", {"fct": entry}))[
        "fct"
    ]


@pytest.mark.parametrize("name", TAKEN)
def test_a_rule_reads_as_written_and_fits_the_schema(name: str) -> None:
    entry, expected = TAKEN[name]

    assert read(entry) == expected
    assert fits(entry)


@pytest.mark.parametrize("name", REFUSED)
def test_a_wrong_rule_names_its_setting_and_fails_the_schema(name: str) -> None:
    entry, message = REFUSED[name]

    with pytest.raises(ConfigError, match=rf"dbt\.model_refresh\.fct.*{message}"):
        _ = read(entry)
    assert not fits(entry)


def test_a_model_is_named_as_dbt_names_it() -> None:
    with pytest.raises(ConfigError, match=r"dbt\.model_refresh\.fct-orders"):
        _ = model_refresh(
            Reader("client.yaml", "dbt.model_refresh", {"fct-orders": {"at": "06:00"}})
        )
