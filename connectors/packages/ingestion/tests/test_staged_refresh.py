"""The consumer only records a complete, published day window."""

from dataclasses import replace
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import duckdb
import pytest
import sqlalchemy as sa

from analytics_ingestion.kit.load_record import LoadRecord, RawTable
from analytics_ingestion.kit.refresh_publication import Publication
from analytics_ingestion.kit.staged_refresh import Attempt, StagedRefresh
from analytics_ingestion.roster.source import ROSTER


def test_complete_refresh_records_clipped_days_and_snapshot() -> None:
    zone = ZoneInfo("America/Los_Angeles")
    start = datetime(2026, 3, 8, tzinfo=zone)
    end = datetime(2026, 3, 9, 8, tzinfo=zone)
    engine = sa.create_engine("sqlite://")
    record = LoadRecord(
        engine.execution_options(schema_translate_map={"load_record": None})
    )
    record.create()
    counts = {t.name: 2 for t in ROSTER.tables}
    first = Attempt("a" * 32, "raw_attempt", start, end)
    second = replace(first, token="b" * 32)
    batch = StagedRefresh.complete(ROSTER, first, counts)
    with duckdb.connect() as db:
        db.execute("create schema control")
        sink = Publication(db, "control", "raw_roster")
        sink.install()
        assert sink.revoke(batch.attempt.token) == "revoked"
        assert batch.publish(sink, record) == "revoked"
        assert not record.tables()
        batch = StagedRefresh.complete(ROSTER, second, counts)
        for schema in ["raw_roster", "raw_attempt"]:
            db.execute(f"create schema {schema}")
            for t in batch.tables:
                db.execute(f"create table {schema}.{t.name} ({t.key} bigint)")
                db.execute(f"insert into {schema}.{t.name} values (1),(2)")
        assert sink.claim(batch.attempt.token) == "claimed"
        for _ in range(2):
            assert batch.publish(sink, record) == "published"
        changed = StagedRefresh.complete(
            ROSTER, replace(second, end=end + timedelta(hours=1)), counts
        )
        with pytest.raises(ValueError, match="receipt"):
            changed.publish(sink, record)
    rows = record.read(RawTable("roster", "clicks")).days
    assert len(rows) == 2
    assert rows[start.date()].read_through == datetime(2026, 3, 9, tzinfo=zone)
    assert rows[end.date()].read_through == end
    snapshot = record.read(RawTable("roster", "contacts")).snapshot
    assert snapshot is not None and snapshot.read_through == end
    del counts["delete_events"]
    with pytest.raises(ValueError, match="manifest"):
        StagedRefresh.complete(ROSTER, first, counts)
