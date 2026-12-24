"""Non-unique keys can lose distinct shipments on either SQL adapter."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from analytics_client_config import SqlSnapshot, SqlWindowedTable

from analytics_ingestion.kit.windowed import load
from tests import bigquery_fakes as bq
from tests import snowflake_fakes as sf
from tests.duckdb_reads import source_rows

START = datetime(2026, 1, 1, tzinfo=UTC)
NEXT = START + timedelta(days=1)
END = NEXT + timedelta(days=1)
FIRST = (START, NEXT)
SHORT = ("order_id", "line_id")
FULL = (*SHORT, "shipment_id")
A = "(200, 7, 'A', 12.25, '2026-01-01 12:00:00.000000')"
B = "(200, 7, 'B', 8.75, '2026-01-01 12:00:00.000000')"

ROW_A = ("A", Decimal("12.25"))
ROW_B = ("B", Decimal("8.75"))
CORRECTED = ("B", Decimal("9.25"))


@pytest.mark.parametrize("adapter", ["bigquery", "snowflake"])
@pytest.mark.parametrize(
    "case",
    [
        (spec, reverse)
        for spec in (
            SqlWindowedTable("updated_at", SHORT),
            SqlWindowedTable("updated_at", FULL),
            SqlWindowedTable("updated_at", FULL, prune_deletes=False),
            SqlSnapshot(),
        )
        for reverse in (True, False)
    ],
)
def test_two_shipments_of_one_line(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    adapter: str,
    case: tuple[SqlWindowedTable | SqlSnapshot, bool],
) -> None:
    spec, reverse = case
    # Profile snapshots by shipment too, but never configure a merge key for them.
    key = spec.primary_key if isinstance(spec, SqlWindowedTable) else FULL
    tables = {"shipments": spec}
    if adapter == "bigquery":
        fake = bq.FakeBigQuery(tmp_path).install(monkeypatch)
        source = bq.goodday(replace(bq.CONNECTION, tables=tables))
        env = bq.environment(tmp_path)
    else:
        fake = sf.FakeSnowflake(tmp_path).install(monkeypatch)
        source = sf.heap(replace(sf.CONNECTION, tables=tables))
        env = sf.environment(tmp_path)
    raw = "raw_" + source.name.replace(".", "_")
    fake.run(
        "create table shipments (order_id integer, line_id integer, shipment_id text, "
        "amount numeric(20,2), updated_at timestamp)",
        "insert into shipments values " + ", ".join((B, A) if reverse else (A, B)),
    )

    def loaded() -> list[tuple[object, ...]]:
        return source_rows(
            tmp_path,
            source.name,
            f"select shipment_id, amount from {raw}.shipments order by 1",
        )

    def check_input(expected: tuple[int, int, int, int], where: str = "") -> None:
        """Compare rows, distinct groups, excess rows and colliding groups."""
        with fake.engine.connect() as connection:
            counts = connection.exec_driver_sql(
                "select sum(n), count(*), sum(n - 1), sum(n > 1) from "
                f"(select count(*) n from shipments {where} group by {', '.join(key)})"
            ).one()
        assert counts == expected

    groups = 1 if key == SHORT else 2
    # Replay the same window, then deliver an exact copy of A.
    for rows in (2, 2, 3):
        if rows == 3:
            fake.run("insert into shipments values " + A)
        # Only the group containing A can collide in this fixture.
        check_input((rows, groups, rows - groups, int(rows > groups)))
        report = load(source, env, FIRST)
        assert report["shipments_rows"] == rows
        if key == SHORT:
            assert loaded() in ([ROW_A], [ROW_B])
            assert report["shipments_keys_rows"] == 1
        elif isinstance(spec, SqlSnapshot) and rows == 3:
            assert loaded() == [ROW_A, ROW_A, ROW_B]
        else:
            assert loaded() == [ROW_A, ROW_B]

    if isinstance(spec, SqlSnapshot):
        return
    fake.run(
        "update shipments set amount=9.25, updated_at='2026-01-02 12:00:00.000000' "
        "where shipment_id='B'"
    )
    check_input((1, 1, 0, 0), "where updated_at >= '2026-01-02'")
    report = load(source, env, (NEXT, END), ["shipments"])
    assert report["shipments_rows"] == 1
    corrected = [CORRECTED] if key == SHORT else [ROW_A, CORRECTED]
    assert loaded() == corrected

    fake.run("delete from shipments where shipment_id='A'")
    check_input((1, 1, 0, 0))
    if spec.prune_deletes:
        report = load(source, env, (NEXT, END), ["shipments_keys"])
        assert report["shipments_keys_rows"] == 1
        assert loaded() == [CORRECTED]
    else:
        report = load(source, env, (NEXT, END))
        assert "shipments_keys_rows" not in report
        assert loaded() == corrected
