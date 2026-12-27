"""When successful loads ask for one automatic dbt build.

The sensor reads the instance in defs/dbt_build.py. Only the cursor persists.
A postponed request keeps its old cursor so even after a restart the same
successes still count, and the first completion still sets the deadline.
"""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime

import dagster as dg
from analytics_client_config.run_tags import AFTER_LOADS, LOADS_RAW

# Dagster's implicit asset job and schedule tags are internal.
from dagster._core.definitions.assets.job.asset_job import IMPLICIT_ASSET_JOB_NAME
from dagster._core.storage.tags import (
    PARENT_RUN_ID_TAG,
    RETRY_NUMBER_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)

JOB_NAME = "dbt_build"
# The ingestion code location's name in deploy/dagster/workspace.yaml.
INGESTION_LOCATION = "ingestion"
TICK_SECONDS = 60
# Dagster checks for due sensors on a five-second loop. Allow two passes
# beyond the minimum interval so a normal check can still meet the deadline.
WAKEUP_SECONDS = TICK_SECONDS + 10
MAX_WAIT_SECONDS = 5 * 60


@dataclass(frozen=True)
class Run:
    """A run as Dagster saw it, including its actual start and end in seconds.

    ``at`` is when a successful run succeeded. Dagster's last update also moves
    when anyone edits a run's tags, long after a build consumed the run. It
    stands in only where no end or success event was recorded; ``timed`` is
    then False."""

    run_id: str
    job: str
    location: str | None
    at: datetime
    tags: Mapping[str, str]
    backfill: str | None = None
    start_time: float | None = None
    end_time: float | None = None
    timed: bool = True


@dataclass(frozen=True)
class EndedBackfill:
    """A history load that ended, when, and the loads of it that succeeded."""

    backfill_id: str
    ended: datetime
    jobs: tuple[str, ...]


@dataclass(frozen=True)
class Activity:
    """History loads and in-flight runs read before fetching successes."""

    running_history: frozenset[str]
    ended_history: tuple[EndedBackfill, ...]
    read: datetime
    active: tuple[Run, ...] = ()
    completed_history: frozenset[str] = frozenset()

    def at_read(self) -> "Activity":
        """Defer an end observed after the read, including its runs."""
        later = {b.backfill_id for b in self.ended_history if b.ended > self.read}
        ends = tuple(b for b in self.ended_history if b.ended <= self.read)
        return Activity(
            self.running_history.union(later),
            ends,
            self.read,
            self.active,
            self.completed_history.difference(later),
        )


@dataclass(frozen=True)
class Decision:
    """What one sensor tick does, and the cursor it leaves."""

    request: dg.RunRequest | dg.SkipReason
    cursor: str


def is_load(run: Run) -> bool:
    # Dagster's implicit asset job has no toolkit tag. In ingestion it only
    # materializes raw data, including when it runs an asset-based backfill.
    return run.location == INGESTION_LOCATION and (
        LOADS_RAW.items() <= run.tags.items() or run.job == IMPLICIT_ASSET_JOB_NAME
    )


def _latest(cursor: str, times: Sequence[datetime], read: datetime) -> str:
    """The cursor after this tick: the latest success or end it saw, but no
    later than when it read the history loads. A history load can end after
    that read and before a later run is read; the next tick sees it end."""
    after = datetime.fromisoformat(cursor)
    latest = min(max([after, *times]), read)
    return latest.isoformat() if latest > after else cursor


def _run_key(loads: Sequence[Run], ended: Sequence[EndedBackfill]) -> str:
    """Keyed by the last load, or else by the last history load to end and when,
    so a history load resumed and ended again builds again. A load whose
    success has no time can come back after a tag edit, with its key already
    used, so it names the build only when nothing else can."""
    timed = [run for run in loads if run.timed]
    if timed or not ended:
        return f"{JOB_NAME}:{(timed or loads)[-1].run_id}"
    last = max(ended, key=lambda backfill: backfill.ended)
    return f"{JOB_NAME}:backfill:{last.backfill_id}:{int(last.ended.timestamp())}"


def _scheduled(run: Run) -> bool:
    # A manual re-execution inherits both schedule tags. Only an automatic
    # retry gets a fresh retry number in addition to its parent run tag.
    if PARENT_RUN_ID_TAG in run.tags and not run.tags.get(RETRY_NUMBER_TAG):
        return False
    return (
        run.backfill is None
        and bool(run.tags.get(SCHEDULE_NAME_TAG))
        and bool(run.tags.get(SCHEDULED_EXECUTION_TIME_TAG))
    )


def _wait_for_overlap(loads: Sequence[Run], activity: Activity) -> bool:
    """Only siblings already running at the first success can delay it.

    Reserve a tick for waking up. A later success or a tag update cannot
    extend the wait. Ignore loads that had already run for five minutes:
    one slow load should not make every later wave wait. A run can finish
    between the active and successful reads.
    """
    if not loads or not all(_scheduled(run) for run in loads):
        return False
    first = min(run.end_time or 0.0 for run in loads)
    # A success can be newer than the first read. Keep the cursor bound to
    # that read for history safety, but this wait has only just started.
    age = max(0.0, activity.read.timestamp() - first)
    if first <= 0 or age > MAX_WAIT_SECONDS - WAKEUP_SECONDS:
        return False
    done = {run.run_id for run in loads}
    return any(
        run.run_id not in done
        and run.start_time is not None
        and 0 <= first - run.start_time < MAX_WAIT_SECONDS
        and _scheduled(run)
        and is_load(run)
        for run in activity.active
    )


def decide(
    runs: Iterable[Run],
    cursor: str,
    build_waiting: bool,
    activity: Activity,
) -> Decision:
    """Ask for a build when loads succeeded, or a history load ended, after
    ``cursor``.

    ``runs`` are runs that succeeded, in any code location, read after
    ``activity``. One that succeeded by ``cursor`` was already counted, so
    editing its tags asks for nothing. A load of a history load still
    running asks for no build: the history load asks for one when it ends.
    While waiting for overlapping schedules, keep the cursor. Otherwise
    move to the latest success or end seen, up to when the history loads
    were read. A run seen again asks again under the same run key, and
    Dagster starts a run key once. When the first tick skipped it for a
    waiting build that has since started, that key was never used, so the
    second tick asks for one more build: redundant, never a lost one."""
    after = datetime.fromisoformat(cursor)
    seen = sorted((run for run in runs if run.at > after), key=lambda run: run.at)
    ended = [backfill for backfill in activity.ended_history if backfill.ended > after]
    times = [run.at for run in seen] + [backfill.ended for backfill in ended]
    latest = _latest(cursor, times, activity.read)
    loads = [
        run
        for run in seen
        if is_load(run) and run.backfill not in activity.running_history
    ]
    ended = [backfill for backfill in ended if backfill.jobs]
    if not loads and not ended:
        return Decision(dg.SkipReason("No load has succeeded since"), latest)
    if build_waiting:
        reason = "A build is waiting to start and will read these loads"
        return Decision(dg.SkipReason(reason), latest)
    if not ended and _wait_for_overlap(loads, activity):
        reason = "Waiting up to five minutes for overlapping scheduled loads"
        return Decision(dg.SkipReason(reason), cursor)
    jobs = {run.job for run in loads} | {job for b in ended for job in b.jobs}
    request = dg.RunRequest(
        run_key=_run_key(loads, ended),
        tags={AFTER_LOADS: ", ".join(sorted(jobs))[:255]},
    )
    return Decision(request, latest)
