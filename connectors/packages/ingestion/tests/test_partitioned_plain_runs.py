"""Plain runs of a windowed source, with no days: a run started by hand
without a schedule catches up from the last loaded day, or refuses and
points to a history load (``kit.partitioned``)."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import dagster as dg
import pytest

from analytics_ingestion.kit import load_record
from analytics_ingestion.kit.load_record import (
    DayRead,
    LoadRecord,
    RawTable,
)
from analytics_ingestion.kit.plan import Days, NeedsHistory, catch_up
from tests.source_environment import write_settings
from tests.test_partitioned import (
    EVENTS,
    JOB,
    NAME,
    OTHERS,
    SNAPSHOT,
    TABLES,
    Recorder,
    definitions,
    run,
)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, str]:
    found = write_settings(tmp_path)
    for name, value in found.items():
        monkeypatch.setenv(name, value)
    return found


ZONE = ZoneInfo("America/New_York")


def _days_before_today(count: int) -> list[str]:
    """``count`` days, oldest first, ending the day before today."""
    today = datetime.now(ZONE).date()
    return [(today - timedelta(days=n)).isoformat() for n in range(count, 0, -1)]


def plain_run(
    defs: dg.Definitions,
    instance: dg.DagsterInstance,
    tables: list[dg.AssetKey] | None = None,
) -> dg.ExecuteInProcessResult:
    """A run with no days, as load.start without a schedule starts."""
    return defs.resolve_job_def(JOB).execute_in_process(
        instance=instance, asset_selection=tables, raise_on_error=False
    )


@pytest.mark.usefixtures("env")
@pytest.mark.parametrize("behind", [None, 8])
def test_a_plain_run_that_needs_history_refuses_before_it_reads(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, behind: int | None
) -> None:
    recorder = Recorder((*TABLES, SNAPSHOT))
    defs = definitions(monkeypatch, tmp_path, recorder)
    with dg.instance_for_test() as instance:
        if behind is not None:
            # The last day loaded is ``behind`` days before today.
            day = _days_before_today(behind)[0]
            assert run(defs, instance, (day, day), [EVENTS, OTHERS]).success
            recorder.windows.clear()
        result = plain_run(defs, instance)

    assert not result.success
    assert recorder.windows == []
    failures = result.get_step_failure_events()
    assert len(failures) == 2
    reason = "has never loaded its days" if behind is None else "8 days behind"
    for failure in failures:
        message = failure.step_failure_data.error
        assert message is not None
        assert JOB in message.message
        assert reason in message.message
        assert "history load" in message.message
    assert not [e for e in result.all_events if e.is_step_up_for_retry]


def _read_all_of(
    record: LoadRecord,
    daily: dg.DailyPartitionsDefinition,
    *days: str,
    key: dg.AssetKey = EVENTS,
) -> None:
    """Record the table as read through the end of each of ``days``."""
    for day in days:
        end = daily.time_window_for_partition_key(day).end.astimezone(UTC)
        read = DayRead(date.fromisoformat(day), end, end, "earlier")
        assert record.save_days(RawTable(NAME, key.path[-1]), [read])


def test_catch_up_reads_at_most_a_week() -> None:
    daily = dg.DailyPartitionsDefinition(
        start_date="2026-07-01", timezone="America/New_York", end_offset=1
    )
    days = Days(daily, 1, {"events": EVENTS, "others": OTHERS})
    now = datetime(2026, 7, 20, 15, tzinfo=UTC)

    record = load_record.open_record({})
    _read_all_of(record, daily, "2026-07-13")
    # Seven days after the 13th, through the 20th, today.
    assert catch_up(record, days, [EVENTS], now) == ("2026-07-12", "2026-07-20")
    _read_all_of(record, daily, "2026-07-20")
    # The 14th to the 19th were skipped: the run starts at the first of them.
    assert catch_up(record, days, [EVENTS], now) == ("2026-07-14", "2026-07-20")

    record.clear(NAME)
    _read_all_of(record, daily, "2026-07-12")
    with pytest.raises(NeedsHistory, match="8 days behind"):
        _ = catch_up(record, days, [EVENTS], now)
    with pytest.raises(NeedsHistory, match="never loaded"):
        _ = catch_up(record, days, [EVENTS, OTHERS], now)

    record.clear(NAME)
    _read_all_of(record, daily, "2026-07-02", "2026-07-19")
    # A hole too old to read with the days since names its first day.
    with pytest.raises(NeedsHistory, match="has not read all of 2026-07-03"):
        _ = catch_up(record, days, [EVENTS], now)

    record.clear(NAME)
    # A read of the 13th that stopped before the day ended.
    cut = daily.time_window_for_partition_key("2026-07-13").start.astimezone(UTC)
    short = DayRead(date(2026, 7, 13), cut, None, "earlier")
    assert record.save_days(RawTable(NAME, "events"), [short])
    _read_all_of(record, daily, "2026-07-20")
    # The run starts at the day cut short, before the skipped ones.
    assert catch_up(record, days, [EVENTS], now) == ("2026-07-13", "2026-07-20")
