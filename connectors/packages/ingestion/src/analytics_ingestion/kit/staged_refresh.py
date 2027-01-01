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
class StagedRefresh:
    source: str
    start: datetime
    end: datetime
    token: str
    stage: str
    tables: tuple[Relation, ...]

    @classmethod
    def complete(
        cls,
        source: WindowedSource,
        start: datetime,
        end: datetime,
        token: str,
        stage: str,
        counts: Mapping[str, int],
    ) -> "StagedRefresh":
        """Start at reporting midnight. Counts describe final, deduplicated tables."""
        if (
            start.utcoffset() is None
            or end.utcoffset() is None
            or start >= end
            or start.time() != datetime.min.time()
        ):
            raise ValueError("Expected an aware window beginning at local midnight")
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
        return cls(source.name, start, end, token, stage, tuple(tables))

    def publish(self, publication: Publication, record: LoadRecord) -> str:
        """A retry repeats the warehouse receipt check before saving missing days."""
        state = publication.publish(
            self.token,
            self.stage,
            self.tables,
            scope=(
                self.source,
                str(self.start.tzinfo),
                self.start.isoformat(),
                self.end.isoformat(),
            ),
        )
        if state == "published":
            self._record(record)
        return state

    def _record(self, record: LoadRecord) -> None:
        facts = {"window_end": self.end.astimezone(UTC).isoformat()}
        at = self.start
        reads: list[DayRead] = []
        while at < self.end:
            tomorrow = at + timedelta(days=1)
            reads.append(day_read((at, tomorrow), facts, self.token))
            at = tomorrow
        for table in self.tables:
            key = RawTable(self.source, table.name)
            if table.windowed:
                record.save_days(key, reads)
            else:
                record.save_snapshot(key, SnapshotRead(self.end, self.token))
