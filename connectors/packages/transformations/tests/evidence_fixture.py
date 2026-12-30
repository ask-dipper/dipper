"""One build of a small project: orders feed sales and attribution, and
touchpoints feed attribution, with the loads around it."""

from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta

from analytics_transformations import build_evidence, dbt_after_loads
from analytics_transformations.build_evidence import (
    DagsterRun,
    Finished,
    Planned,
    Timing,
)
from analytics_transformations.dbt_runs import EVERYTHING, NodeResult, Unloaded
from analytics_transformations.first_loads import Load, Loads, Read
from analytics_transformations.manifest_values import mapping, sequence
from analytics_transformations.model_ledger import Ledger, Success

T0 = datetime(2026, 7, 4, 10, tzinfo=UTC)
ORDERS, TOUCHES = "source.p.orders.o", "source.p.touches.t"
SALES, ATTRIBUTION = "model.p.sales", "model.p.attribution"
VIEW = "model.p.stg_orders"
OLD = {ORDERS: "db.raw_orders=5:2;rows=3", TOUCHES: "db.raw_touches=1:1;rows=9"}


def _node(kind: str, *reads: str) -> dict[str, object]:
    return {
        "resource_type": "model",
        "config": {"materialized": kind},
        "depends_on": {"nodes": list(reads), "macros": []},
    }


def _manifest() -> dict[str, object]:
    """Orders feed sales and attribution; touchpoints feed attribution."""
    nodes: dict[str, dict[str, object]] = {
        VIEW: _node("view", ORDERS),
        SALES: _node("table", VIEW),
        ATTRIBUTION: _node("incremental", VIEW, TOUCHES),
    }
    children = {
        ORDERS: [VIEW],
        TOUCHES: [ATTRIBUTION],
        VIEW: [SALES, ATTRIBUTION],
    }
    return {
        "nodes": nodes,
        "sources": {ORDERS: {"name": "orders"}, TOUCHES: {"identifier": "TOUCHES"}},
        "child_map": children,
    }


def planned_build(
    loads: Mapping[str, str],
    changes: dbt_after_loads.Changes | None = None,
    kept: tuple[str, ...] = (),
) -> Planned:
    return Planned(
        Read(T0, T0 + timedelta(seconds=30)),
        _manifest(),
        Unloaded(views=(VIEW,), present_tables=(SALES, ATTRIBUTION), loads=loads),
        dbt_after_loads.AfterLoads(
            EVERYTHING,
            tables=kept,
            scope="changed_inputs" if changes else "manual",
            changes=changes,
        ),
    )


def finished(**statuses: str) -> Finished:
    ids = {"sales": SALES, "attribution": ATTRIBUTION, "view": VIEW}
    nodes = [NodeResult(ids[name], how, None, None) for name, how in statuses.items()]
    tests = [NodeResult("test.p.unique", "pass", None, 0)]
    return Finished([*nodes, *tests], {ids[name]: _five(name) for name in statuses})


def _five(name: str) -> Timing:
    """Five minutes, except for a node dbt gave no times."""
    if name == "view":
        return Timing()
    return Timing(T0.isoformat(), (T0 + timedelta(minutes=5)).isoformat(), 300.0)


def last_builds(at: datetime = T0 - timedelta(minutes=15)) -> Ledger:
    read = at - timedelta(seconds=30)
    last = Success(at.isoformat(), read.isoformat(), at.isoformat(), "before", OLD)
    return dict.fromkeys((SALES, ATTRIBUTION, VIEW), last)


def entries(report: Mapping[str, object]) -> dict[str, dict[str, object]]:
    """The report's models by ID, each with only the reasons published."""
    found = [mapping(each) for each in sequence(list(sequence(report["models"])))]
    for each in found:
        assert set(sequence(each["why"])) <= set(build_evidence.REASONS)
    return {str(each["id"]): each for each in found}


def load_run(run: str, minutes: float = 10, **more: object) -> Load:
    """A load of raw orders that took a minute and ended that long before T0."""
    ended = T0 - timedelta(minutes=minutes)
    began = ended - timedelta(minutes=1)
    load = Load(run, f"{run}_load", "raw_orders", None, began, ended, succeeded=True)
    return replace(load, **more)


def dagster_with(*runs: Load, whole: bool = True) -> DagsterRun:
    return DagsterRun("now", lambda _: Loads(runs, whole))


def named(report: Mapping[str, object], id_: str) -> tuple[list[str], bool]:
    """The runs a model names, and whether it says that is all of them."""
    entry = entries(report)[id_]
    loads = [mapping(each) for each in sequence(list(sequence(report["loads"])))]
    names = [
        str(loads[int(str(at))]["run"])
        for at in sequence(list(sequence(entry["loads"])))
    ]
    return sorted(names), entry["loads_known"] is True
