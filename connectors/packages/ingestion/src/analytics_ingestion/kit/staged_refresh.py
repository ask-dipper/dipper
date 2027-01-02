"""A complete refresh can repair its load record after a lost commit reply.

Only flat, single-key tables with ordinary merge or snapshot semantics. The
staging schema belongs to this attempt alone. A frozen batch, including its
window, is a workflow checkpoint; customer rows never enter that checkpoint.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from analytics_ingestion.kit.load_record import (
    DayRead,
    LoadRecord,
    RawTable,
    SnapshotRead,
    day_read,
)
from analytics_ingestion.kit.refresh_publication import Publication, Relation
from analytics_ingestion.kit.windowed import WindowedSource


@dataclass(frozen=True)
class Attempt:
    """One read: its token, its private staging schema and its window."""

    token: str
    stage: str
    start: datetime
    end: datetime

    def __post_init__(self) -> None:
        """Start at reporting midnight."""
        if (
            self.start.utcoffset() is None
            or self.end.utcoffset() is None
            or self.start >= self.end
            or self.start.time() != datetime.min.time()
        ):
            raise ValueError("Expected an aware window beginning at local midnight")


@dataclass(frozen=True)
class StagedRefresh:
    source: str
    attempt: Attempt
    tables: tuple[Relation, ...]

    @classmethod
    def complete(
        cls, source: WindowedSource, attempt: Attempt, counts: Mapping[str, int]
    ) -> "StagedRefresh":
        """Counts describe final, deduplicated tables."""
        if not counts or set(counts) != {t.name for t in source.tables}:
            raise ValueError("Incomplete refresh manifest")
        tables: list[Relation] = []
        for table in source.tables:
            if (
                len(table.primary_key) != 1
                or table.nested
                or table.prunes
                or table.parent
                or table.keep_history
            ):
                raise ValueError(f"Unsupported refresh table {table.name}")
            rows = counts[table.name]
            if rows < 0 or (not table.windowed and not rows):
                raise ValueError(f"Unsafe row count for {table.name}")
            tables.append(
                Relation(table.name, table.primary_key[0], table.windowed, rows)
            )
        return cls(source.name, attempt, tuple(tables))

    def publish(self, publication: Publication, record: LoadRecord) -> str:
        """A retry repeats the warehouse receipt check before saving missing days."""
        state = publication.publish(
            self.attempt.token,
            self.attempt.stage,
            self.tables,
            scope=(
                self.source,
                str(self.attempt.start.tzinfo),
                self.attempt.start.isoformat(),
                self.attempt.end.isoformat(),
            ),
        )
        if state == "published":
            self._record(record)
        return state

    def _record(self, record: LoadRecord) -> None:
        facts = {"window_end": self.attempt.end.astimezone(UTC).isoformat()}
        at = self.attempt.start
        reads: list[DayRead] = []
        while at < self.attempt.end:
            tomorrow = at + timedelta(days=1)
            reads.append(day_read((at, tomorrow), facts, self.attempt.token))
            at = tomorrow
        for table in self.tables:
            key = RawTable(self.source, table.name)
            if table.windowed:
                record.save_days(key, reads)
            else:
                record.save_snapshot(
                    key, SnapshotRead(self.attempt.end, self.attempt.token)
                )
