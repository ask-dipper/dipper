"""An incremental model that waited, against a table built whole from the same
rows (ADR 0123): no gap may leave rows out without a word."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import dagster as dg
import pytest

from tests.model_build import rows
from tests.refresh_project import RULE, World, built, failure, state
from tests.refresh_project import world as new_world

pytestmark = [pytest.mark.dbt("fqn:*", "source:*"), pytest.mark.dbt_subprocess]


def _events(meta: str = "") -> str:
    """Reads again three days of rows, by when they were loaded."""
    return (
        "{{ config(schema='marts', materialized='incremental', unique_key='id'"
        + meta
        + ") }}\n"
        "select id, loaded_at from {{ source('raw_shop', 'orders') }}\n"
        "{% if is_incremental() %} where loaded_at > now() - interval 3 day"
        " {% endif %}\n"
    )


REFERENCE = (
    "{{ config(schema='marts', materialized='table') }}\n"
    "select id, loaded_at from {{ source('raw_shop', 'orders') }}\n"
)
INCREMENTAL = {**RULE, "reread_days": 3}


@pytest.fixture
def world(tmp_path: Path) -> World:
    found = new_world(tmp_path)
    found.file("fct_events.sql", _events())
    found.file("fct_events_whole.sql", REFERENCE)
    found.rules(fct_events=INCREMENTAL)
    _ = found.build()
    return found


def _missing(world: World) -> int:
    """Rows the reference has and the incremental model hasn't."""
    query = (
        "select count(*) from local_marts.fct_events_whole anti join "
        "local_marts.fct_events using (id)"
    )
    return int(str(rows(world.database, query)[0][0]))


def _days_ago(days: float) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


def test_a_gap_within_the_days_it_reads_again_catches_up(world: World) -> None:
    world.wait(2)
    world.orders(at=_days_ago(1.5))
    world.orders()
    assert "fct_events" not in built(world.build())
    assert _missing(world) == 2

    world.touchpoints()
    assert "fct_events" in built(world.build())
    assert _missing(world) == 0


def test_a_longer_gap_never_builds_incrementally(world: World) -> None:
    world.wait(10)
    world.orders(at=_days_ago(6))
    world.touchpoints()
    report = world.build()
    found = state(report, "fct_events")
    assert (found["state"], found["why"]) == ("stopped", "gap_too_long")
    assert "history_rebuildable" in str(found["problem"])
    assert _missing(world) == 1

    # Someone who builds by hand asked for this model too, so they hear of it.
    with pytest.raises(dg.Failure, match="fct_events: Rows waited longer") as raised:
        _ = world.build(automatic=False)
    assert "fct_sales" in built(failure(raised.value))
    # Taking the rule out doesn't make the gap safe.
    world.rules()
    assert state(world.build(), "fct_events")["state"] == "stopped"
    assert _missing(world) == 1

    # The project says every row can be recreated.
    world.file("fct_events.sql", _events(", meta={'history_rebuildable': true}"))
    world.rules(fct_events=INCREMENTAL)
    rebuilt = world.build()
    assert state(rebuilt, "fct_events")["why"] == "gap_too_long"
    assert "fct_events" in built(rebuilt)
    assert _missing(world) == 0
    world.orders()
    assert state(world.build(), "fct_events")["state"] == "waiting"


def test_a_protected_model_is_never_rebuilt(world: World) -> None:
    protected = ", meta={'history_rebuildable': true}, full_refresh=false"
    world.file("fct_events.sql", _events(protected))
    _ = world.build()
    world.wait(10)
    world.touchpoints()

    assert state(world.build(), "fct_events")["state"] == "stopped"


def test_a_model_built_from_a_stopped_one_is_due_once_that_moves_on(
    world: World,
) -> None:
    reads = REFERENCE.replace("source('raw_shop', 'orders')", "ref('fct_events')")
    world.file("fct_reader.sql", reads)
    world.rules(fct_events=INCREMENTAL, fct_reader=RULE)
    _ = world.build()
    world.orders()
    _ = world.build()
    world.wait(10)
    # A change and a load make both due, and the gap stops the first.
    world.file(
        "fct_events.sql", _events().replace("select id,", "select id * 10 as id,")
    )
    world.touchpoints()
    report = world.build()
    assert state(report, "fct_events")["state"] == "stopped"
    assert "fct_reader" in built(report)

    # Nothing new has loaded, and still what it lacked is on its way.
    world.rules(fct_events={**RULE, "reread_days": 30}, fct_reader=RULE)
    report = world.build()
    assert "fct_events" in built(report)
    found = state(report, "fct_reader")
    assert (found["state"], found["why"]) == ("builds", "read_stopped")
    query = "select id from local_marts.{} order by id"
    assert rows(world.database, query.format("fct_reader")) == rows(
        world.database, query.format("fct_events")
    )
