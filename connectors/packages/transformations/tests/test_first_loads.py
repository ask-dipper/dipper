"""Which loads a build says it was the first to read (ADR 0122)."""

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta

import dagster as dg
import pytest
from analytics_client_config.run_tags import DATASET, LOADS_RAW, TABLES

from analytics_transformations import dbt_after_loads
from analytics_transformations.build_evidence import evidence
from analytics_transformations.first_loads import Load
from analytics_transformations.load_runs import loads_since
from tests.evidence_fixture import (
    ATTRIBUTION,
    ORDERS,
    SALES,
    T0,
    TOUCHES,
    dagster_with,
    entries,
    finished,
    last_builds,
    load_run,
    named,
    planned_build,
)

NOW = {ORDERS: "db.raw_orders=6:3;rows=4", TOUCHES: "db.raw_touches=2:2;rows=9"}
BOTH = dbt_after_loads.Changes(loads=frozenset({ORDERS, TOUCHES}))


def _sales_after(*runs: Load, whole: bool = True) -> tuple[list[str], bool]:
    """What sales names when raw orders changed."""
    found = evidence(
        planned_build(NOW, BOTH),
        finished(sales="success"),
        last_builds(),
        dagster_with(*runs, whole=whole),
    )
    return named(found.report, SALES)


def test_a_model_names_only_the_loads_it_was_the_first_to_read() -> None:
    touches = load_run("touches", 5, dataset="raw_touches")
    runs = dagster_with(load_run("old", 20), load_run("orders"), touches)

    found = evidence(
        planned_build(NOW, BOTH),
        finished(sales="success", attribution="success"),
        last_builds(),
        runs,
    )

    assert entries(found.report)[SALES]["why"] == ["new_load"]
    assert named(found.report, SALES) == (["orders"], True)
    assert named(found.report, ATTRIBUTION) == (["orders", "touches"], True)


@pytest.mark.parametrize(
    "other",
    [
        # It ended while this build read the marks, or while the last one did.
        load_run("other", -0.2),
        load_run("other", 15.2),
        # It is still running, and may have written already.
        load_run("other", ended=None, succeeded=False),
        # It failed, maybe after it wrote some of its tables.
        load_run("other", 5, succeeded=False),
        # It doesn't say where it wrote.
        load_run("other", 5, dataset=None),
        # Dagster never recorded its start.
        load_run("other", 5, started=None),
    ],
)
def test_a_load_that_may_or_may_not_be_new_is_not_named(other: Load) -> None:
    assert _sales_after(load_run("orders"), other) == (["orders"], False)


def test_a_change_no_load_explains_is_unknown() -> None:
    assert _sales_after() == ([], False)
    assert _sales_after(load_run("orders"), whole=False) == (["orders"], False)
    # The load ended before the last build read, so something else changed it.
    assert _sales_after(load_run("old", 20)) == ([], False)
    # It began after this build read, so it can't be what changed.
    later = load_run("later", -5)
    assert _sales_after(load_run("orders"), later) == (["orders"], True)


def test_a_load_of_another_table_in_the_dataset_is_not_named() -> None:
    orders = load_run("orders", tables=frozenset({"orders"}))
    products = load_run("products", 5, tables=frozenset({"products"}))

    assert _sales_after(orders, products) == (["orders"], True)
    # The dataset changed for a table sales doesn't read: nothing is new to it.
    assert _sales_after(products) == ([], True)


def test_loads_from_too_long_ago_are_not_all_known() -> None:
    long_ago = last_builds(T0 - timedelta(days=9))
    found = evidence(
        planned_build(NOW, BOTH),
        finished(sales="success"),
        long_ago,
        dagster_with(load_run("orders")),
    )

    assert named(found.report, SALES) == (["orders"], False)


def _run_of(
    instance: dg.DagsterInstance, job: str, tags: Mapping[str, str], *, ok: bool = True
) -> str:
    @dg.op(name=f"{job}_op")
    def work() -> None:
        if not ok:
            raise RuntimeError("stopped partway")

    load = dg.GraphDefinition(name=job, node_defs=[work])
    done = load.to_job(tags={**LOADS_RAW, **tags})  # pyright: ignore[reportUnknownMemberType]  # Dagster leaves part of to_job untyped.
    return done.execute_in_process(instance=instance, raise_on_error=False).run_id


def test_loads_are_read_from_dagster_however_they_ended(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def is_load(_: object) -> bool:
        return True

    monkeypatch.setattr("analytics_transformations.dbt_trigger.is_load", is_load)
    before = datetime.now(UTC)
    with dg.instance_for_test() as instance:
        orders = {DATASET: "RAW_Shop", TABLES: "orders refunds"}
        fine = _run_of(instance, "orders_load", orders)
        failed = _run_of(instance, "touches_load", {}, ok=False)

        found = {load.run: load for load in loads_since(instance)(before).found}
        assert found[fine].dataset == "raw_shop"
        assert found[fine].tables == {"orders", "refunds"}
        assert found[fine].succeeded
        assert (found[failed].dataset, found[failed].succeeded) == (None, False)
        assert found[failed].ended is not None
        later = loads_since(instance)(datetime.now(UTC) + timedelta(minutes=1))
        assert later.found == ()
