"""Roster reads one window through dlt's REST source, against an offline fake."""

from datetime import timedelta
from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.roster.source import ROSTER
from tests.conftest import ThrottledAdapter
from tests.roster_fakes import (
    END,
    START,
    FakeRoster,
    attribution,
    day,
    deleted,
    environment,
    rows,
)
from tests.source_environment import ROSTER_TOKEN

REWARDS = "/v2/referral-rewards"
TABLES = {"attributions", "referral_rewards", "clicks", "contacts", "delete_events"}


def test_a_window_loads_every_page_in_the_declared_shape(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    roster = FakeRoster().install(throttled_adapter)

    report = load(ROSTER, environment(tmp_path), (START, END))

    assert {name: report[f"{name}_rows"] for name in TABLES} == {
        "attributions": 3,
        "referral_rewards": 10,
        "clicks": 3,
        "contacts": 5,
        "delete_events": 1,
    }
    assert set(roster.headers) == {f"Bearer {ROSTER_TOKEN}"}
    # Nested fields are columns, numbers keep JSON's spelling and the one
    # list stays a list.
    assert rows(
        tmp_path,
        "select attribution_id, ambassador__email_address, order__order_id, "
        "order__external_order_id, order__total_price, new_customer, "
        "order__discount_codes::json->>1, order__cancelled_at, updated_at, "
        "_synced_at is not null from raw_roster.attributions order by 1 limit 1",
    ) == [
        (1, "ada@example.com", "101", "5550000000001", "19.99", "true")
        + ("B", None, "2026-01-01T00:00:00.000Z", True)
    ]
    assert rows(
        tmp_path,
        "select contact_id, program__program_name, shipping_address__city, "
        "magic_code, life_time_points from raw_roster.contacts order by 1 limit 1",
    ) == [(1, "Ambassadors", "Provo", None, "120")]
    # Undeclared fields are dropped and no list becomes a table of its own.
    assert {
        name
        for (name,) in rows(
            tmp_path,
            "select table_name from information_schema.tables "
            "where table_schema = 'raw_roster' and table_name not like '_dlt%'",
        )
    } == TABLES


def test_more_deletes_at_one_millisecond_than_a_page_holds_fail_the_window(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    """Walking back cannot page inside one millisecond, so a full page there
    fails the read in place of ending it with the rest unread."""
    roster = FakeRoster().install(throttled_adapter)
    roster.events = [
        deleted(key, 500 + key, "2026-01-05T00:00:30.000Z") for key in range(60)
    ] + [deleted(100 + key, 700 + key, day(5)) for key in range(10)]
    window = (START + timedelta(days=4), START + timedelta(days=5))

    with pytest.raises(
        PipelineStepFailed, match=r"delete_events.*2026-01-05T00:00:30.000Z"
    ):
        _ = load(ROSTER, environment(tmp_path), window, ["delete_events"])


def test_a_delete_without_its_time_fails_the_window(
    tmp_path: Path,
    throttled_adapter: ThrottledAdapter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Walking back pages by ``createdAt``; a full page with a row that lacks
    it once counted as a short page and ended the read with the rest unread."""
    roster = FakeRoster().install(throttled_adapter)
    roster.events = [
        deleted(key, 500 + key, f"2026-01-05T00:00:{key:02d}.000Z") for key in range(60)
    ]
    in_window = roster.rows

    def untimed(path: str, params: dict[str, str]) -> list[dict[str, object]]:
        return [
            {name: value for name, value in row.items() if name != "createdAt"}
            if row.get("eventId") == 59
            else row
            for row in in_window(path, params)
        ]

    monkeypatch.setattr(roster, "rows", untimed)
    window = (START + timedelta(days=4), START + timedelta(days=5))

    with pytest.raises(PipelineStepFailed, match="delete_events.*without createdAt"):
        _ = load(ROSTER, environment(tmp_path), window, ["delete_events"])


def test_a_refused_request_fails_the_window_and_loads_nothing(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    env = environment(tmp_path)
    roster = FakeRoster().install(throttled_adapter)
    _ = load(ROSTER, env, (START, END))
    roster.failures[REWARDS] = [401]
    roster.attributions.append(attribution(4, day(10)))

    with pytest.raises(PipelineStepFailed):
        _ = load(ROSTER, env, (START, END))

    assert rows(tmp_path, "select count(*) from raw_roster.attributions") == [(3,)]


def test_a_record_without_its_key_fails_the_window(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    roster = FakeRoster().install(throttled_adapter)
    del roster.contacts[0]["contactId"]

    with pytest.raises(PipelineStepFailed, match="without contact_id"):
        _ = load(ROSTER, environment(tmp_path), (START, END))


def test_slow_rewards_retry_at_small_page_size(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeRoster().install(throttled_adapter)
    api.failures[REWARDS] = [504, 504]
    result = load(ROSTER, environment(tmp_path), (START, END), ["referral_rewards"])
    assert result["referral_rewards_rows"] == 10
    assert [p["pageSize"] for p in api.asked(REWARDS)] == ["250", "250", "10"]
