"""Publishing a change goes by the refresh rules (ADR 0123): it builds what
the change touches, and leaves other waiting models waiting."""

from pathlib import Path

import dagster as dg
import pytest

from tests.refresh_project import World, built, failure, state
from tests.refresh_project import world as a_world

RULE = {"after": ["touchpoints_load"]}
EXTRA = "{{ config(materialized='table', schema='marts') }} select 1 as id"
EVENTS = """{{ config(materialized='incremental', unique_key='id', schema='marts') }}
select id, loaded_at from {{ source('raw_shop', 'orders') }}
{% if is_incremental() %}
where loaded_at > (select max(loaded_at) - interval 3 day from {{ this }})
{% endif %}
"""


@pytest.fixture
def world(tmp_path: Path) -> World:
    return a_world(tmp_path)


def test_a_change_wakes_only_the_waiting_model_it_touches(world: World) -> None:
    world.rules(fct_attribution=RULE)
    _ = world.build()
    before = world.table("fct_attribution")
    world.orders()

    world.file("fct_extra.sql", EXTRA)
    report = world.build(publish=True)
    assert {"fct_extra", "fct_sales"} <= built(report)
    assert "fct_attribution" not in built(report)
    assert state(report, "fct_attribution")["state"] == "waiting"
    assert world.table("fct_attribution") == before

    sql = world.repo / "transform" / "models" / "fct_attribution.sql"
    world.file("fct_attribution.sql", f"{sql.read_text()}\n-- a change\n")
    report = world.build(publish=True)
    found = state(report, "fct_attribution")
    assert (found["state"], found["why"]) == ("builds", "project_changed")
    assert world.table("fct_attribution") != before
    assert state(world.build(), "fct_attribution")["state"] == "waiting"


def test_a_change_fails_only_for_a_stopped_model_it_touches(world: World) -> None:
    world.file("fct_events.sql", EVENTS)
    world.rules(fct_events={**RULE, "reread_days": 3})
    _ = world.build()
    world.wait(5)
    world.touchpoints()
    assert state(world.build(), "fct_events")["state"] == "stopped"

    world.file("fct_extra.sql", EXTRA)
    report = world.build(publish=True)
    assert "fct_extra" in built(report)
    assert state(report, "fct_events")["state"] == "stopped"

    world.file("fct_events.sql", f"{EVENTS}\n-- a change\n")
    with pytest.raises(dg.Failure, match="Built all but: fct_events") as raised:
        _ = world.build(publish=True)
    assert state(failure(raised.value), "fct_events")["still_due"] is True
