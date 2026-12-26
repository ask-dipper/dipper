"""Bound the extra delay and account for each successful scheduled load."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import dagster as dg
import pytest
from analytics_client_config.run_tags import AFTER_LOADS, LOADS_RAW
from dagster._core.storage.tags import (
    PARENT_RUN_ID_TAG,
    RETRY_NUMBER_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)

from analytics_transformations import dbt_trigger as trigger

START = datetime(2026, 12, 1, 11, 59, tzinfo=UTC)
CURSOR = START.isoformat()


def _at(seconds: int) -> datetime:
    return START + timedelta(seconds=seconds)


def _run(job: str, start: int, end: int) -> trigger.Run:
    return trigger.Run(
        run_id=f"{job}-{start}",
        job=job,
        location="ingestion",
        updated=_at(end),
        tags={
            **LOADS_RAW,
            SCHEDULE_NAME_TAG: f"{job}_schedule",
            SCHEDULED_EXECUTION_TIME_TAG: START.isoformat(),
        },
        start_time=_at(start).timestamp(),
        end_time=_at(end).timestamp(),
    )


FIRST = _run("orders", 0, 10)
SECOND = _run("visits", 0, 209)
LONG = _run("returns", 0, 630)


def _activity(seconds: int, *running: trigger.Run) -> trigger.Activity:
    active = tuple(replace(run, end_time=None) for run in running)
    return trigger.Activity(frozenset(), (), _at(seconds), active)


def test_the_first_success_sets_the_deadline_even_after_another_success() -> None:
    # An updated tag after completion should not move the deadline either.
    finished = [SECOND, replace(FIRST, updated=_at(221))]
    held = trigger.decide(finished, CURSOR, False, _activity(240, LONG))
    assert isinstance(held.request, dg.SkipReason)
    assert held.cursor == CURSOR
    # Allow ten seconds beyond the one-minute minimum between checks.
    for now in (241, 250, 251, 310, 600):
        due = trigger.decide(finished, held.cursor, False, _activity(now, LONG))
        assert isinstance(due.request, dg.RunRequest)
        assert due.request.tags[AFTER_LOADS] == "orders, visits"
        assert due.cursor == _at(221).isoformat()


@pytest.mark.parametrize(
    ("finished", "active"),
    [
        (replace(FIRST, end_time=None), LONG),
        (FIRST, replace(LONG, start_time=None)),
        (FIRST, _run("old", -291, 450)),
        (replace(FIRST, tags=LOADS_RAW), LONG),
        (replace(FIRST, backfill="already-ended"), LONG),
        (FIRST, replace(LONG, tags={**LOADS_RAW, SCHEDULE_NAME_TAG: "job"})),
        # A load that just finished may also appear in the earlier active read.
        (FIRST, FIRST),
    ],
)
def test_only_proven_overlap_delays_a_build(
    finished: trigger.Run, active: trigger.Run
) -> None:
    result = trigger.decide([finished], CURSOR, False, _activity(30, active))
    assert isinstance(result.request, dg.RunRequest)


def test_a_run_finishing_between_reads_waits_without_moving_the_cursor() -> None:
    # Orders ended after the first read and may appear in both snapshots.
    held = trigger.decide([FIRST], CURSOR, False, _activity(9, FIRST, LONG))
    assert isinstance(held.request, dg.SkipReason)
    assert held.cursor == CURSOR
    due = trigger.decide([FIRST], held.cursor, False, _activity(69))
    assert isinstance(due.request, dg.RunRequest)
    assert due.cursor == FIRST.updated.isoformat()


@pytest.mark.parametrize("manual_finished", [True, False])
def test_inherited_schedule_tags_do_not_make_a_manual_rerun_wait(
    manual_finished: bool,
) -> None:
    inherited = {**FIRST.tags, PARENT_RUN_ID_TAG: "parent"}
    finished = replace(FIRST, tags=inherited) if manual_finished else FIRST
    active = LONG if manual_finished else replace(LONG, tags=inherited)
    decision = trigger.decide([finished], CURSOR, False, _activity(60, active))
    assert isinstance(decision.request, dg.RunRequest)


def test_a_scheduled_automatic_retry_can_still_share_a_build() -> None:
    tags = {**FIRST.tags, PARENT_RUN_ID_TAG: "parent", RETRY_NUMBER_TAG: "1"}
    retry = replace(FIRST, tags=tags)
    held = trigger.decide([retry], CURSOR, False, _activity(60, LONG))
    assert isinstance(held.request, dg.SkipReason)
    assert held.cursor == CURSOR


def test_a_queued_build_covers_the_batch_and_history_can_end_during_the_wait() -> None:
    activity = _activity(30, LONG)
    queued = trigger.decide([FIRST], CURSOR, True, activity)
    assert isinstance(queued.request, dg.SkipReason)
    assert queued.cursor == FIRST.updated.isoformat()
    ended = trigger.EndedBackfill("old", _at(25), ("customers",))
    history = replace(activity, ended_history=(ended,))
    due = trigger.decide([FIRST], CURSOR, False, history)
    assert isinstance(due.request, dg.RunRequest)
    assert due.request.tags[AFTER_LOADS] == "customers, orders"
    assert due.cursor == ended.ended.isoformat()


def _replay(runs: list[trigger.Run], *, observe_active: bool) -> list[tuple[int, str]]:
    """One-minute sensor ticks with immediate starts and no queue delay."""
    cursor = CURSOR
    builds: list[tuple[int, str]] = []
    for seconds in range(60, 901, 60):
        now = _at(seconds)
        arrived = [
            run for run in runs if datetime.fromisoformat(cursor) < run.updated <= now
        ]
        running = [
            run
            for run in runs
            if observe_active
            and run.start_time is not None
            and run.start_time <= now.timestamp()
            and run.updated > now
        ]
        tick = trigger.decide(arrived, cursor, False, _activity(seconds, *running))
        cursor = tick.cursor
        if isinstance(tick.request, dg.RunRequest):
            builds.append((seconds, tick.request.tags[AFTER_LOADS]))
    return builds


def test_two_waves_and_a_slow_tail_keep_every_success_in_exactly_one_request() -> None:
    runs = [FIRST, SECOND, LONG, _run("ads", 330, 343), _run("stock", 332, 453)]
    # The long-running load may delay the first wave. It has already had
    # five minutes when the next wave starts, so that wave can finish early.
    assert _replay(runs, observe_active=False) == [
        (60, "orders"),
        (240, "visits"),
        (360, "ads"),
        (480, "stock"),
        (660, "returns"),
    ]
    assert _replay(runs, observe_active=True) == [
        (300, "orders, visits"),
        (480, "ads, stock"),
        (660, "returns"),
    ]
