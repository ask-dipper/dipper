"""A cancelled or replayed refresh cannot overwrite the next one."""

from collections.abc import Iterator

import duckdb
import pytest

from analytics_ingestion.kit.refresh_publication import Publication, Relation

FIRST = "a" * 32
SECOND = "b" * 32


type Warehouse = tuple[duckdb.DuckDBPyConnection, Publication]


@pytest.fixture
def warehouse() -> Iterator[Warehouse]:
    with duckdb.connect() as db:
        for schema in ["raw_roster", "raw_attempt", "control"]:
            db.execute(f"create schema {schema}")
        for table in ["clicks", "contacts"]:
            for schema in ["raw_roster", "raw_attempt"]:
                db.execute(f"create table {schema}.{table}(id bigint, payload varchar)")
            db.execute(f"insert into raw_roster.{table} values (1,'old'),(2,'unseen')")
            db.execute(f"insert into raw_attempt.{table} values (1,'new'),(3,'added')")
        pub = Publication(db, "control", "raw_roster")
        pub.install()
        yield db, pub


TABLES = (Relation("clicks", "id", True, 2), Relation("contacts", "id", False, 2))


def test_revoke_before_claim_and_replay_after_success(warehouse: Warehouse) -> None:
    db, pub = warehouse
    assert pub.revoke(FIRST) == "revoked"
    assert pub.claim(FIRST) == "revoked"
    assert pub.claim(SECOND) == "claimed"
    assert pub.publish(SECOND, "raw_attempt", TABLES) == "published"
    assert pub.publish(FIRST, "raw_attempt", TABLES) == "revoked"
    assert pub.revoke(SECOND) == "published"
    db.execute("drop schema raw_attempt cascade")
    assert pub.publish(SECOND, "raw_attempt", TABLES) == "published"
    assert db.execute("select * from raw_roster.clicks order by id").fetchall() == [
        (1, "new"),
        (2, "unseen"),
        (3, "added"),
    ]
    assert db.execute("select * from raw_roster.contacts order by id").fetchall() == [
        (1, "new"),
        (3, "added"),
    ]


def test_snapshot_failure_rolls_back_prior_merge(warehouse: Warehouse) -> None:
    db, pub = warehouse
    assert pub.claim(FIRST) == "claimed"
    db.execute("update raw_attempt.contacts set id=1")
    with pytest.raises(ValueError, match="key"):
        pub.publish(FIRST, "raw_attempt", TABLES)
    for name in ["clicks", "contacts"]:
        assert db.execute(
            f"select * from raw_roster.{name} order by id"
        ).fetchall() == [(1, "old"), (2, "unseen")]
    assert pub.revoke(FIRST) == "revoked"


def test_newer_attempt_excludes_late_writer(warehouse: Warehouse) -> None:
    _, pub = warehouse
    assert pub.claim(FIRST) == "claimed"
    assert pub.claim(SECOND) == "claimed"
    assert pub.publish(SECOND, "raw_attempt", TABLES) == "published"
    assert pub.publish(FIRST, "raw_attempt", TABLES) == "superseded"


def test_replay_with_another_manifest_is_refused(warehouse: Warehouse) -> None:
    _, pub = warehouse
    assert pub.claim(FIRST) == "claimed"
    assert pub.publish(FIRST, "raw_attempt", TABLES) == "published"
    with pytest.raises(ValueError, match="receipt"):
        pub.publish(FIRST, "raw_attempt", TABLES[:1])
    with pytest.raises(ValueError, match="receipt"):
        pub.publish(FIRST, "raw_other", TABLES)


def test_empty_snapshot_cannot_wipe_contacts(warehouse: Warehouse) -> None:
    db, pub = warehouse
    assert pub.claim(FIRST) == "claimed"
    db.execute("delete from raw_attempt.contacts")
    with pytest.raises(ValueError, match="key count"):
        pub.publish(FIRST, "raw_attempt", [Relation("contacts", "id", False, 0)])
    assert db.execute("select count(*) from raw_roster.contacts").fetchall() == [(2,)]


def test_schema_drift_leaves_snapshot_intact(warehouse: Warehouse) -> None:
    db, pub = warehouse
    assert pub.claim(FIRST) == "claimed"
    db.execute("alter table raw_attempt.contacts add column unexpected bigint")
    with pytest.raises(ValueError, match="Schema mismatch"):
        pub.publish(FIRST, "raw_attempt", TABLES)
    assert db.execute("select count(*) from raw_roster.clicks").fetchall() == [(2,)]


def test_saved_receipts_stay_valid(warehouse: Warehouse) -> None:
    """A changed hash would refuse the replay of an already published refresh."""
    db, pub = warehouse
    db.execute("delete from raw_attempt.clicks where id=3")
    pub.claim(FIRST)
    tables = [Relation("clicks", "id", True, 1)]
    scope = ("roster", "UTC", "start", "end")
    assert pub.publish(FIRST, "raw_attempt", tables, scope=scope) == "published"
    assert db.execute("select manifest from control.attempts").fetchall() == [
        ("9559537afc87abc2e84cc9603bd20ae321dddf2064185984336e7d1f857d10b0",)
    ]
