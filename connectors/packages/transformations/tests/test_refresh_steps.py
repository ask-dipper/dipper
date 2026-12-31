"""Builds that rebuild a model whole, and what reads one that waited, judged by
the rows in the tables (ADR 0123)."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import duckdb
import pytest

from tests.model_build import rows
from tests.refresh_project import RULE, TABLE, World, built, failure, state
from tests.refresh_project import world as new_world

pytestmark = [pytest.mark.dbt("fqn:*", "source:*"), pytest.mark.dbt_subprocess]

ORDERS = "{{ source('raw_shop', 'orders') }}"
REREAD = {**RULE, "reread_days": 3}
SAFE = ", meta={'history_rebuildable': true}"


def _events(reads: str, meta: str = SAFE, extra: str = "") -> str:
    """Adds rows, reading again three days of them by when they were loaded."""
    return (
        "{{ config(schema='marts', materialized='incremental', unique_key='id'"
        + meta
        + ") }}\n"
        f"select id, loaded_at{extra} from {reads}\n"
        "{% if is_incremental() %} where loaded_at > now() - interval 3 day"
        " {% endif %}\n"
    )


def _all(reads: str, columns: str = "id, loaded_at") -> str:
    return TABLE + f"select {columns} from {reads}\n"


def _ref(name: str) -> str:
    return "{{ ref('" + name + "') }}"


@pytest.fixture
def world(tmp_path: Path) -> World:
    return new_world(tmp_path)


def _ids(world: World, name: str) -> list[object]:
    query = f"select id from local_marts.{name} order by id"  # test names
    return [row[0] for row in rows(world.database, query)]


def _days_ago(days: float) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


def _run_sql(world: World, sql: str) -> None:
    with duckdb.connect(str(world.database)) as con:
        _ = con.execute(sql)


def _fails(world: World, *, automatic: bool = True) -> dict[str, object]:
    with pytest.raises(dg.Failure) as raised:
        _ = world.build(automatic=automatic)
    return failure(raised.value)


def test_a_folder_named_like_a_model_is_another_matter(world: World) -> None:
    world.orders()
    world.file("ev_a.sql", _events(ORDERS))
    world.file("ev_a/ev_a_kept.sql", _events(ORDERS, meta=""))
    world.file("ev_a/ev_a_daily.sql", _all(ORDERS))
    world.rules(ev_a=REREAD)
    _ = world.build()
    # Raw history is trimmed, so only the protected table still has the row.
    _run_sql(world, "delete from raw_shop.orders where id = 1")
    world.orders()
    waits = world.build()
    assert "ev_a" not in built(waits)
    assert {"ev_a_kept", "ev_a_daily"} <= built(waits)

    world.wait(10)
    world.touchpoints()
    assert state(world.build(), "ev_a")["why"] == "gap_too_long"
    assert _ids(world, "ev_a") == [2, 3]
    assert _ids(world, "ev_a_kept") == [1, 2, 3]


def test_rebuilt_models_are_built_in_order_with_what_stands_between(
    world: World,
) -> None:
    world.file("ev_a.sql", _events(ORDERS))
    world.file("ev_m.sql", _all(_ref("ev_a")))
    world.file("ev_b.sql", _events(_ref("ev_m")))
    # It reads both ends, so it can pass only once all of them are built.
    world.file(
        "../tests/same.sql",
        f"select id from {_ref('ev_a')} except select id from {_ref('ev_b')}\n",
    )
    world.rules(ev_a=REREAD, ev_b=REREAD)
    _ = world.build()
    world.wait(10)
    world.orders(at=_days_ago(6))
    world.orders()
    world.touchpoints()

    report = world.build()
    assert {"ev_a", "ev_m", "ev_b"} <= built(report)
    assert _ids(world, "ev_a") == _ids(world, "ev_m") == _ids(world, "ev_b")
    assert _ids(world, "ev_b") == [1, 2, 3]
    assert state(world.build(), "ev_b")["state"] == "waiting"


def test_a_failed_rebuild_leaves_what_reads_it_due(world: World) -> None:
    _run_sql(world, "create table raw_shop.broken (x int)")
    broken = ", (select max(error('down')) from raw_shop.broken where x > 0) as e"
    world.file("ev_a.sql", _events(ORDERS, extra=broken))
    world.file("ev_b.sql", _all(_ref("ev_a")))
    world.rules(ev_a=REREAD, ev_b=RULE)
    _ = world.build()
    world.wait(10)
    world.orders(at=_days_ago(6))
    world.touchpoints()
    _run_sql(world, "insert into raw_shop.broken values (1)")

    failed = _fails(world)
    assert not {"ev_a", "ev_b"} & built(failed)
    assert "fct_sales" in built(failed)
    _run_sql(world, "delete from raw_shop.broken")
    assert {"ev_a", "ev_b"} <= built(world.build())
    assert _ids(world, "ev_a") == _ids(world, "ev_b") == [1, 2]


@pytest.mark.parametrize("automatic", [True, False])
def test_a_new_column_reaches_what_reads_a_rebuilt_model(
    world: World, automatic: bool
) -> None:
    world.file("ev_a.sql", _events(ORDERS))
    world.file("ev_d.sql", _all(_ref("ev_a"), "id"))
    world.rules(ev_a=REREAD)
    _ = world.build()
    world.wait(10)
    world.touchpoints()
    world.file("ev_a.sql", _events(ORDERS, extra=", 1 as extra"))
    world.file("ev_d.sql", _all(_ref("ev_a"), "id, extra"))
    assert {"ev_a", "ev_d"} <= built(world.build(automatic=automatic))


def test_a_failing_test_keeps_its_model_due(world: World) -> None:
    few = f"select 1 from {_ref('fct_attribution')} where touchpoints = 2\n"
    world.file("../tests/few.sql", few)
    world.rules(fct_attribution=RULE)
    _ = world.build()
    world.touchpoints()
    first = _fails(world)
    assert "fct_report" not in built(first)

    # Another load doesn't make the bad rows good, or pass them on.
    world.orders()
    again = _fails(world)
    assert state(again, "fct_attribution")["why"] == "tests_not_passed"
    assert world.table("fct_report") == (1, 1)

    world.touchpoints()
    assert "fct_report" in built(world.build())
    assert world.table("fct_report") == (2, 2)
    assert state(world.build(), "fct_attribution")["state"] == "waiting"


def test_an_incremental_model_must_say_how_far_back_it_reads(world: World) -> None:
    """One that is built every day still gets the waiting model's rows late."""
    world.file("ev_a.sql", _all(ORDERS))
    world.file("ev_d.sql", _events(_ref("ev_a"), meta=""))
    world.rules(ev_a=RULE)
    _ = world.build()
    world.orders(at=_days_ago(2))
    report = world.build()
    found = state(report, "ev_a")
    assert (found["state"], found["why"]) == ("not_applied", "incremental_downstream")
    assert {"ev_a", "ev_d"} <= built(report)

    # With days of its own it is known to catch up, or not to.
    world.rules(ev_a=RULE, ev_d={"at": "00:01", "reread_days": 3})
    _ = world.build()
    assert state(world.build(), "ev_a")["state"] == "waiting"
    world.wait(7)
    world.orders(at=_days_ago(6))
    # Its own time has come, so it is built, from what ev_a had read before.
    kept = world.build()
    assert state(kept, "ev_a")["state"] == "waiting"
    world.touchpoints()
    released = world.build()
    assert "ev_a" in built(released)
    assert state(released, "ev_d")["state"] in ("waiting", "stopped")
    assert _ids(world, "ev_a") == [1, 2, 3]


def test_late_rows_stop_a_model_that_was_built_every_day(world: World) -> None:
    world.file("ev_a.sql", _all(ORDERS))
    world.file("ev_d.sql", _events(_ref("ev_a"), meta=""))
    both = {"ev_a": RULE, "ev_d": {**REREAD, "after": ["orders_load"]}}
    world.rules(**both)
    _ = world.build()
    for _ in range(2):
        world.wait(2)
        world.orders(at=_days_ago(1.9))
        world.arrived("orders_load")
        assert "ev_d" in built(world.build())
    assert _ids(world, "ev_d") == [1]

    # The rows of four days ago come through ev_a only now.
    _run_sql(world, "update raw_shop.orders set loaded_at = now() - interval 4 day")
    world.touchpoints()
    world.arrived("orders_load")
    report = world.build()
    assert "ev_a" in built(report)
    found = state(report, "ev_d")
    assert (found["state"], found["why"]) == ("stopped", "gap_too_long")
    # Neither time nor taking the rules out makes it safe.
    world.rules()
    assert state(world.build(), "ev_d")["state"] == "stopped"

    world.file("ev_d.sql", _events(_ref("ev_a")))
    assert "ev_d" in built(world.build())
    assert _ids(world, "ev_d") == _ids(world, "ev_a") == [1, 2, 3]
    assert not world.build()["refresh"]
