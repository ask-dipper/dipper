"""Real builds of a project with refresh rules, judged by the rows in its
tables (ADR 0123)."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import pytest

from analytics_transformations import dbt_state
from analytics_transformations.defs import dbt_build
from tests.refresh_project import MODELS, RULE, TABLE, World, built, failure, state
from tests.refresh_project import world as new_world

pytestmark = [pytest.mark.dbt("fqn:*", "source:*"), pytest.mark.dbt_subprocess]


@pytest.fixture
def world(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> World:
    _on(monkeypatch, "2026-07-04")
    found = new_world(tmp_path)
    _ = found.build()
    found.rules(fct_attribution=RULE)
    return found


def _on(monkeypatch: pytest.MonkeyPatch, day: str) -> None:
    def today(_: object) -> str:
        return day

    for module in (dbt_build, dbt_state):
        monkeypatch.setattr(module, "today", today)


def test_sales_advance_while_attribution_waits_for_a_late_touchpoints_load(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    before = state(world.build(), "fct_attribution")
    # Saving a rule builds nothing by itself.
    assert (before["state"], before["why"]) == ("waiting", "trigger_not_met")

    for orders in (2, 3, 4):
        world.orders()
        report = world.build()
        waits = state(report, "fct_attribution")
        assert "fct_sales" in built(report)
        assert "fct_attribution" not in built(report)
        assert waits["waiting_for"] == ["touchpoints_load"]
        # Its coverage hasn't moved, and it doesn't pass for up to date.
        assert (waits["read_at"], waits["loaded"]) == (
            before["read_at"],
            before["loaded"],
        )
        assert "model.analytics_toolkit.fct_attribution" not in report["unchanged"]  # pyright: ignore[reportOperatorIssue]
        assert world.table("fct_sales") == (orders,)
        assert world.table("fct_attribution") == (1, 1)
        assert world.table("fct_report") == (orders, 1)

    # The first build of a day builds everything else.
    _on(monkeypatch, "2026-07-05")
    assert "fct_attribution" not in built(world.build())
    assert world.table("fct_attribution") == (1, 1)

    # The load failed, then a retry past midnight succeeded, for yesterday.
    world.touchpoints(datetime.now(UTC) - timedelta(hours=20))
    due = world.build()
    assert state(due, "fct_attribution")["why"] == "trigger_met"
    assert {"fct_attribution", "fct_report"} <= built(due)
    assert world.table("fct_attribution") == (4, 2)
    assert world.table("fct_report") == (4, 4)

    # Later orders, or the same success seen again, build it no second time.
    world.orders()
    world.arrivals.append(world.arrivals[-1])
    assert "fct_attribution" not in built(world.build())
    assert world.table("fct_attribution") == (4, 2)


def test_a_failed_build_leaves_the_model_due(world: World) -> None:
    good = MODELS["fct_attribution"]
    world.touchpoints()
    world.file("fct_attribution.sql", TABLE + "select error('no') as n\n")
    with pytest.raises(dg.Failure) as raised:
        _ = world.build()
    assert "fct_attribution" not in built(failure(raised.value))
    world.file("fct_attribution.sql", good)
    world.orders()

    assert "fct_attribution" in built(world.build())
    assert world.table("fct_attribution") == (2, 2)
    assert "fct_attribution" not in built(world.build())


def test_a_project_change_builds_only_what_it_changes(world: World) -> None:
    world.orders()
    world.file("fct_extra.sql", TABLE + "select 1 as id\n")
    unrelated = world.build()
    assert "fct_extra" in built(unrelated)
    assert "fct_attribution" not in built(unrelated)
    assert world.table("fct_attribution") == (1, 1)

    # Its SQL is the same, but what it reads now holds other rows.
    twice = MODELS["stg_shop_orders"]
    world.file("stg_shop_orders.sql", f"{twice}union all {twice.splitlines()[1]}\n")
    changed = world.build()
    assert state(changed, "fct_attribution")["why"] == "project_changed"
    assert world.table("fct_attribution") == (4, 1)


def test_a_build_a_person_starts_and_one_of_a_commit_build_every_model(
    world: World,
) -> None:
    world.orders()
    _ = world.build()
    by_hand = world.build(automatic=False)
    assert state(by_hand, "fct_attribution")["why"] == "not_automatic"
    assert world.table("fct_attribution") == (2, 1)

    # client.yaml at the commit names the rules then; it has none of them.
    world.orders()
    _ = (world.repo / "client.yaml").write_text(
        Path(world.env["ANALYTICS_CLIENT_CONFIG"]).read_text()
    )
    world.file("../../client.yaml", (world.repo / "client.yaml").read_text())
    _ = world.build(automatic=False, ref="HEAD")
    assert world.table("fct_attribution") == (3, 1)
    assert "fct_attribution" not in built(world.build())


def test_restoring_automatic_builds_what_waited(world: World) -> None:
    world.orders()
    assert "fct_attribution" not in built(world.build())
    world.rules()

    # No load is new to the project, but it is to this model.
    report = world.build()
    assert state(report, "fct_attribution")["why"] == "rule_removed"
    assert world.table("fct_attribution") == (2, 1)
    assert not world.build()["refresh"]


def test_a_test_that_reads_a_waiting_model_waits_too(world: World) -> None:
    body = (
        "select 1 from {{ ref('fct_sales') }} s join {{ ref('fct_attribution') }} a"
        " on s.n <> a.n\n"
    )
    _ = world.file("../tests/same.sql", body)
    world.orders()
    assert "fct_sales" in built(world.build())
    world.touchpoints()
    assert "fct_attribution" in built(world.build())
