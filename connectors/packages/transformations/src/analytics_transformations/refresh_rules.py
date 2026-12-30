"""When a model with a ``dbt.model_refresh`` rule is due (ADR 0123).

Pure decisions: which loads arrived, when the model last read, and the time now
go in, and a verdict comes out. ``contract.json`` publishes worked examples of
them under ``dbt_jobs.model_refresh``, which ``tests/refresh_cases.json`` holds.

A period is one time a rule could be met: one scheduled refresh of a single
load, one reporting date for several loads, or one date for a time of day. A
load's period is when its run was scheduled, not when it ended, so one that
succeeds after midnight still belongs to the day it was for. A period counts
from the first success of each load it needs, so running one again adds none.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from analytics_client_config.model_refresh import AfterLoads, AtTime

# A load that succeeds longer after its scheduled time than this meets nothing.
# A period that was met stays met however long its build then fails.
LOOKBACK = timedelta(days=14)
_MINUTE = timedelta(minutes=1)
_DAY = timedelta(days=1)


@dataclass(frozen=True)
class Arrival:
    """One load's scheduled refresh that succeeded."""

    job: str
    scheduled: datetime
    ended: datetime


@dataclass(frozen=True)
class Now:
    """The instant a build decides at, and the reporting time zone."""

    at: datetime
    zone: ZoneInfo


@dataclass(frozen=True)
class Period:
    """A period that was met, and the instant its last input arrived."""

    key: str
    met: datetime


@dataclass(frozen=True)
class Verdict:
    """``periods`` the model has yet to include: it is due when there are any.
    Otherwise ``waiting_for`` names the loads it lacks, for ``period`` when
    some of that period's loads are in."""

    periods: tuple[Period, ...] = ()
    waiting_for: tuple[str, ...] = ()
    period: str | None = None

    @property
    def due(self) -> bool:
        return bool(self.periods)


def due_at(day: date, rule: AtTime, zone: ZoneInfo) -> datetime:
    """The instant ``rule`` falls due on a date. A time the clocks skip falls
    at the first minute after, and one they repeat at its second pass: once
    each, at the instant Dagster's schedules start."""
    local = datetime.combine(day, rule.at)
    while True:
        instant = local.replace(tzinfo=zone, fold=1).astimezone(UTC)
        if instant.astimezone(zone).replace(tzinfo=None) == local:
            return instant
        local += _MINUTE


def _last_due(rule: AtTime, now: Now) -> Period:
    day = now.at.astimezone(now.zone).date()
    while day.isoweekday() not in rule.weekdays or due_at(day, rule, now.zone) > now.at:
        day -= _DAY
    return Period(day.isoformat(), due_at(day, rule, now.zone))


def _first_arrivals(
    rule: AfterLoads, now: Now, arrivals: Iterable[Arrival]
) -> dict[str, dict[str, datetime]]:
    """When each load first arrived, by period and then by job."""
    found: dict[str, dict[str, datetime]] = {}
    for each in arrivals:
        late = each.ended - each.scheduled > LOOKBACK
        if each.job not in rule.jobs or each.ended > now.at or late:
            continue
        key = (
            each.scheduled.astimezone(UTC).isoformat()
            if len(rule.jobs) == 1
            else each.scheduled.astimezone(now.zone).date().isoformat()
        )
        first = found.setdefault(key, {})
        first[each.job] = min(first.get(each.job, each.ended), each.ended)
    return found


def _missing(
    rule: AfterLoads, found: Mapping[str, Mapping[str, datetime]], read: datetime | None
) -> Verdict:
    """What the newest unmet period still needs, once any of it has arrived
    since the model last read; otherwise every load, for a period to come."""
    met = [key for key, first in found.items() if len(first) == len(rule.jobs)]
    open_ = [
        key
        for key, first in found.items()
        if len(first) < len(rule.jobs)
        and key > max(met, default="")
        and (read is None or max(first.values()) > read)
    ]
    if not open_:
        return Verdict(waiting_for=rule.jobs)
    newest = max(open_)
    lacking = tuple(job for job in rule.jobs if job not in found[newest])
    return Verdict(waiting_for=lacking, period=newest)


def verdict(
    rule: AfterLoads | AtTime,
    now: Now,
    arrivals: Iterable[Arrival],
    read: datetime | None,
) -> Verdict:
    """Whether a model is due, given when its last successful build began to
    read its inputs. None is a read nobody recorded: the last period met is
    then due, since one build too many loses nothing."""
    if isinstance(rule, AtTime):
        last = _last_due(rule, now)
        return Verdict((last,)) if read is None or last.met > read else Verdict()
    found = _first_arrivals(rule, now, arrivals)
    met = sorted(
        (
            Period(key, max(first.values()))
            for key, first in found.items()
            if len(first) == len(rule.jobs)
        ),
        key=lambda period: period.key,
    )
    new = tuple(period for period in met if read is None or period.met > read)
    if new:
        return Verdict(new if read is not None else new[-1:])
    return _missing(rule, found, read)
