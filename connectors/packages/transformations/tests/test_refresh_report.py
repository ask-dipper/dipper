"""What builds say of data that waits for a rule: a model that reads a waiting
one holds data of two ages, and never claims loads it did not get (ADR 0123)."""

from collections.abc import Mapping
from dataclasses import replace
from datetime import datetime, time, timedelta
from pathlib import Path
from typing import cast

import dagster as dg
from analytics_client_config.model_refresh import AfterLoads, AtTime, ModelRefresh

from analytics_transformations.build_evidence import (
    Evidence,
    Finished,
    Planned,
    Timing,
    evidence,
    not_started,
)
from analytics_transformations.dbt_runs import NodeResult
from analytics_transformations.defs import dbt_build
from analytics_transformations.first_loads import Read
from analytics_transformations.manifest_values import mapping, sequence
from analytics_transformations.model_ledger import Ledger, read_ledger, write_ledger
from analytics_transformations.refresh_gate import Gate
from analytics_transformations.refresh_report import HELD_RULES
from analytics_transformations.refresh_states import RuleState
from tests.evidence_fixture import (
    ATTRIBUTION,
    OLD,
    ORDERS,
    SALES,
    T0,
    TOUCHES,
    dagster_with,
    last_builds,
    load_run,
    named,
    planned_build,
)

REPORT = "model.p.report"
RULES = {"attribution": ModelRefresh(AfterLoads(("touches_load",)), max_age_hours=30)}
MORE_ORDERS = "db.raw_orders=1783158600.5:2;rows=4"
MORE_TOUCHES = "db.raw_touches=1783157400.5:1;rows=10"
WAITS = RuleState(
    "attribution",
    ATTRIBUTION,
    "waiting",
    "trigger_not_met",
    ("touches_load",),
    read_at=T0 - timedelta(minutes=16),
)


def _planned(at: datetime, marks: Mapping[str, str], state: RuleState) -> Planned:
    """Sales and attribution feed a report. Attribution waits, or builds."""
    planned = planned_build(marks)
    nodes = mapping(mapping(planned.manifest)["nodes"])
    report: dict[str, object] = {
        "resource_type": "model",
        "config": {"materialized": "table"},
        "depends_on": {"nodes": [SALES, ATTRIBUTION]},
    }
    gate = Gate([state], rules=RULES)
    return replace(
        planned,
        manifest={**mapping(planned.manifest), "nodes": {**nodes, REPORT: report}},
        read=Read(at, at + timedelta(seconds=30)),
        plan=replace(planned.plan, held=gate.held),
        refresh=gate,
    )


def _finished(at: datetime, *ids: str) -> Finished:
    ended = (at + timedelta(minutes=5)).isoformat()
    return Finished(
        [NodeResult(id_, "success", None, None) for id_ in ids],
        {id_: Timing(at.isoformat(), ended, 300.0) for id_ in ids},
    )


# Touchpoints loaded while attribution waited, before the first build here.
TOUCHED = load_run("touches", 5, dataset="raw_touches")
ORDERED = load_run("orders", 10)


def _while_waiting(ledger: Ledger) -> Evidence:
    marks = {ORDERS: MORE_ORDERS, TOUCHES: MORE_TOUCHES}
    return evidence(
        _planned(T0, marks, WAITS),
        _finished(T0, SALES, REPORT),
        ledger,
        dagster_with(ORDERED, TOUCHED),
    )


def _before() -> Ledger:
    last = last_builds()
    return {**last, REPORT: last[SALES]}


def _state(found: Evidence) -> dict[str, object]:
    [state] = sequence(list(sequence(found.report["refresh"])))
    return mapping(state)


def test_a_model_that_reads_a_waiting_one_claims_only_what_reached_it() -> None:
    found = _while_waiting(_before())

    assert named(found.report, SALES) == (["orders"], True)
    # The report got the orders through sales, and no touchpoints at all.
    assert named(found.report, REPORT) == (["orders"], True)
    orders = found.ledger[REPORT].data(ORDERS)
    touches = found.ledger[REPORT].data(TOUCHES)
    assert orders is not None
    assert touches is not None
    assert (orders.newest.mark, orders.oldest.mark) == (MORE_ORDERS, OLD[ORDERS])
    assert (touches.newest.mark, touches.oldest.mark) == (OLD[TOUCHES], OLD[TOUCHES])


def test_once_it_is_built_what_waited_counts_as_new_to_its_readers() -> None:
    """The touchpoints loaded before the report's last build, which did not
    include them, as the waiting model had not read them."""
    later = T0 + timedelta(hours=1)
    marks = {ORDERS: MORE_ORDERS, TOUCHES: MORE_TOUCHES}
    due = replace(WAITS, state="builds", why="trigger_met", waiting_for=())
    before = _while_waiting(_before()).ledger

    found = evidence(
        _planned(later, marks, due),
        _finished(later, ATTRIBUTION, REPORT),
        before,
        dagster_with(ORDERED, TOUCHED),
    )

    assert named(found.report, ATTRIBUTION) == (["orders", "touches"], True)
    # It had those orders already, through sales.
    assert named(found.report, REPORT) == (["touches"], True)
    assert found.ledger[REPORT].behind == {}
    # The entry is of the data as this build left it.
    assert _state(found)["read_at"] == later.isoformat()
    assert _state(found)["loaded"] == {
        ORDERS: "2026-07-04T09:50:00.500000+00:00",
        TOUCHES: "2026-07-04T09:30:00.500000+00:00",
    }


def test_a_waiting_models_entry_does_not_move() -> None:
    before = _before()
    waits = _state(_while_waiting(before))

    # A reader can tell an entry of a rule that has changed since.
    assert waits["rule"] == {"after": ["touches_load"], "max_age_hours": 30}
    assert waits["read_at"] == (T0 - timedelta(minutes=16)).isoformat()
    assert _while_waiting(before).ledger[ATTRIBUTION] == before[ATTRIBUTION]


def test_nothing_is_known_through_a_waiting_model_with_no_record() -> None:
    before = {id_: each for id_, each in _before().items() if id_ != ATTRIBUTION}
    found = _while_waiting(before)

    assert named(found.report, REPORT) == ([], False)
    assert found.ledger[REPORT].data(TOUCHES) is None
    assert found.ledger[REPORT].data(ORDERS) is None


def test_the_ledger_keeps_both_ages(tmp_path: Path) -> None:
    env = {"ANALYTICS_DBT_STATE_PATH": str(tmp_path)}
    ledger = _while_waiting(_before()).ledger

    write_ledger(env, "local", ledger)

    assert read_ledger(env, "local") == ledger


def test_a_report_says_whether_any_model_could_wait() -> None:
    planned = _planned(T0, OLD, WAITS)
    can = evidence(planned, Finished(), {}, dagster_with())
    planned = replace(planned, refresh=Gate(cannot_wait="A hook reads results."))
    cannot = evidence(planned, Finished(), {}, dagster_with())

    assert can.report["cannot_wait"] is None
    assert cannot.report["cannot_wait"] == "A hook reads results."
    # A run that never read the project doesn't know.
    [never] = not_started().values()
    assert "cannot_wait" not in mapping(never.value)


def _held(rules: Mapping[str, ModelRefresh]) -> object:
    job = dbt_build.build_definitions(True, rules=rules).resolve_job_def("dbt_build")
    return cast(dg.JsonMetadataValue, job.metadata[HELD_RULES]).value


def test_the_job_says_which_rules_it_holds_as_client_yaml_writes_them() -> None:
    assert _held({}) == {}
    assert _held(
        {
            "fct_b": ModelRefresh(AtTime(time(6), (1, 2)), reread_days=4),
            "fct_a": ModelRefresh(AfterLoads(("x_load", "y_load")), max_age_hours=30),
            "fct_d": ModelRefresh(AtTime(time(18, 30))),
            "fct_c": ModelRefresh(None, max_age_hours=48),
        }
    ) == {
        "fct_a": {"after": ["x_load", "y_load"], "max_age_hours": 30},
        "fct_b": {"at": "06:00", "weekdays": [1, 2], "reread_days": 4},
        "fct_c": {"max_age_hours": 48},
        "fct_d": {"at": "18:30"},
    }
