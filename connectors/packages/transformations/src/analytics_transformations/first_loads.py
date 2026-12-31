"""Which loads a model's build was the first to include (ADR 0122).

A build knows what it read only from the load marks, which it reads at some
moment between two instants. A load that ended before that span is among the
marks and one that started after it is not. One that ran during it may be
either, so it is never named: the build says instead that its list may be
short. So does a load that failed, since it may have written some tables, and
one that names no dataset. A cause is certain here or it is unknown.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

# How far back a build looks, and how many loads it lists. A model that last
# worked longer ago says its list may be short.
LOOKBACK = timedelta(days=7)
MOST_LISTED = 500


@dataclass(frozen=True)
class Load:
    """One run that loads raw data. ``dataset`` is None where the run names
    none, and ``tables`` where it may write any table there. ``ended`` is None
    while it runs."""

    run: str
    job: str
    dataset: str | None
    tables: frozenset[str] | None
    started: datetime | None
    ended: datetime | None
    succeeded: bool


@dataclass(frozen=True)
class Loads:
    """The loads that may have written after an instant. ``whole`` is False
    when there may be others."""

    found: tuple[Load, ...] = ()
    whole: bool = True


@dataclass(frozen=True)
class Read:
    """The instants a build's reading of the load marks falls between."""

    after: datetime
    by: datetime


@dataclass(frozen=True)
class NewInput:
    """A model's input since its own last build: when that build read, when
    this one did, and the tables the model reads of each raw dataset that
    changed between. Either reading may be that of a waiting model it reads."""

    last: Read
    now: Read
    tables: Mapping[str, frozenset[str]]


@dataclass(frozen=True)
class First:
    """The loads a model includes for the first time, and whether that is all
    of them."""

    loads: tuple[Load, ...] = ()
    known: bool = False


def _certain(load: Load, last: Read, now: Read) -> bool:
    """The last build can't have read any of it, and this one read it all."""
    return (
        load.succeeded
        and load.started is not None
        and load.ended is not None
        and load.started > last.by
        and load.ended <= now.after
    )


def _apart(load: Load, last: Read, now: Read) -> bool:
    """It was over before the last build read, or began after this one did."""
    if load.ended is not None and load.ended <= last.after:
        return True
    return load.started is not None and load.started > now.by


def _writes(load: Load, tables: frozenset[str]) -> bool:
    """dlt keeps a nested list in a table named after its parent."""
    return load.tables is None or any(
        table == parent or table.startswith(f"{parent}__")
        for table in tables
        for parent in load.tables
    )


def _first(new: NewInput, loads: Loads) -> First:
    now = new.now
    since = [load for load in loads.found if not _apart(load, new.last, now)]
    named: list[Load] = []
    known = loads.whole and new.last.after >= now.after - LOOKBACK
    for load in since:
        if load.dataset is not None and load.dataset not in new.tables:
            continue
        certain = load.dataset is not None and _certain(load, new.last, now)
        reads = load.dataset is None or _writes(load, new.tables[load.dataset])
        if certain and reads:
            named.append(load)
        elif reads:
            known = False
    # Each change needs a load that explains it, even one of another table.
    explained = {load.dataset for load in since if _certain(load, new.last, now)}
    return First(tuple(named), known and explained >= new.tables.keys())


def first(new: Sequence[NewInput] | None, loads: Loads) -> First:
    """What one model includes for the first time; None is input it can't
    compare."""
    if new is None:
        return First()
    each = [_first(one, loads) for one in new]
    named = {load.run: load for found in each for load in found.loads}
    return First(tuple(named.values()), all(found.known for found in each))


def listed(firsts: Sequence[First]) -> tuple[Load, ...]:
    """The loads any model names, newest first, as far as they fit."""
    found = {load.run: load for each in firsts for load in each.loads}
    newest = sorted(found.values(), key=_ended, reverse=True)
    return tuple(newest[:MOST_LISTED])


def _ended(load: Load) -> tuple[str, str]:
    return (load.ended.isoformat() if load.ended else "", load.run)
