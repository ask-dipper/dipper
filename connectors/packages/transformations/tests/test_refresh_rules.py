"""When a model with a refresh rule is due, case by case (ADR 0123)."""

import json
from datetime import UTC, date, datetime, time
from pathlib import Path
from typing import TypedDict, cast
from zoneinfo import ZoneInfo

import pytest
from analytics_client_config.model_refresh import AtTime, model_refresh
from analytics_client_config.reader import Reader

from analytics_transformations.refresh_rules import Arrival, Now, due_at, verdict

NEW_YORK = ZoneInfo("America/New_York")


class Arrived(TypedDict):
    load: str
    scheduled: str
    ended: str


class Case(TypedDict):
    name: str
    says: str
    zone: str
    rule: dict[str, object]
    now: str
    last_read: str | None
    arrivals: list[Arrived]
    due: list[str]
    waiting_for: list[str]
    period: str | None


CASES = cast(
    list[Case],
    json.loads(Path(__file__).with_name("refresh_cases.json").read_text()),
)


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_a_published_example_is_what_a_build_decides(case: Case) -> None:
    rule = model_refresh(Reader("client.yaml", "", {"m": case["rule"]}))["m"].trigger
    assert rule is not None
    read = case["last_read"]

    found = verdict(
        rule,
        Now(datetime.fromisoformat(case["now"]), ZoneInfo(case["zone"])),
        [
            Arrival(
                each["load"],
                datetime.fromisoformat(each["scheduled"]),
                datetime.fromisoformat(each["ended"]),
            )
            for each in case["arrivals"]
        ],
        None if read is None else datetime.fromisoformat(read),
    )

    assert [period.key for period in found.periods] == case["due"]
    assert found.due == bool(case["due"])
    assert (list(found.waiting_for), found.period) == (
        case["waiting_for"],
        case["period"],
    )


def test_names_of_examples_are_distinct() -> None:
    assert len({case["name"] for case in CASES}) == len(CASES)


@pytest.mark.parametrize(
    ("day", "at", "instant"),
    [
        (date(2026, 11, 18), time(6), datetime(2026, 11, 18, 11, tzinfo=UTC)),
        (date(2026, 7, 1), time(6), datetime(2026, 7, 1, 10, tzinfo=UTC)),
        (date(2026, 3, 8), time(2, 30), datetime(2026, 3, 8, 7, tzinfo=UTC)),
        (date(2026, 11, 1), time(1, 30), datetime(2026, 11, 1, 6, 30, tzinfo=UTC)),
    ],
)
def test_a_time_of_day_is_one_instant_whatever_the_clocks_do(
    day: date, at: time, instant: datetime
) -> None:
    assert due_at(day, AtTime(at), NEW_YORK) == instant
