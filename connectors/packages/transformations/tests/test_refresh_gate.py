"""What a build does about each refresh rule, from fake manifests (ADR 0123).
``test_refresh_build`` runs the same decisions with dbt."""

from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from analytics_client_config.model_refresh import AfterLoads, AtTime, ModelRefresh

from analytics_transformations.dbt_runs import Unloaded
from analytics_transformations.dbt_state import STATE_VARIABLE
from analytics_transformations.manifest_values import mapping
from analytics_transformations.model_ledger import Success
from analytics_transformations.refresh_gate import (
    ADVICE,
    PARTIAL_BUILDS,
    Build,
    Gate,
    Past,
    RuleState,
    gate,
)
from analytics_transformations.refresh_progress import (
    Progress,
    definitions,
    holding,
    known,
    read_progress,
    write_progress,
)
from analytics_transformations.refresh_rules import Arrival, Now

NOW = datetime(2026, 7, 4, 15, tzinfo=UTC)
ZONE = ZoneInfo("America/New_York")
MODEL = "model.p.fct"
RULE = ModelRefresh(AfterLoads(("touch_load",)), reread_days=3)


def _manifest(
    kind: str = "table", *others: Mapping[str, object], **config: object
) -> dict[str, object]:
    nothing: list[str] = []
    node: dict[str, object] = {
        "unique_id": MODEL,
        "resource_type": "model",
        "package_name": "p",
        "name": "fct",
        "fqn": ["p", "fct"],
        "original_file_path": "models/fct.sql",
        "config": {"materialized": kind, **config},
        "depends_on": {"nodes": nothing, "macros": nothing},
    }
    nodes = {str(each["unique_id"]): each for each in (node, *others)}
    return {"metadata": {"project_name": "p"}, "nodes": nodes, "sources": {}}


def _hook(sql: str) -> dict[str, object]:
    return {
        "unique_id": "operation.p.hook",
        "resource_type": "operation",
        "package_name": "p",
        "name": "p-on-run-end-0",
        "raw_code": sql,
    }


def _build(manifest: object | None = None, *, automatic: bool = True) -> Build:
    return Build(
        manifest or _manifest(),
        Unloaded(present_tables=(MODEL,)),
        Now(NOW, ZONE),
        automatic,
    )


def _past(days: float = 1, *ended: datetime, held: bool = False) -> Past:
    def arrivals(jobs: Sequence[str], _: datetime) -> Sequence[Arrival]:
        return [Arrival(jobs[0], each, each) for each in ended]

    last = Progress(NOW - timedelta(days=days), "same", held)
    return Past({MODEL: last}, {MODEL: "same"}, arrivals)


def _only(found: Gate) -> RuleState:
    [state] = found.states
    return state


def _why(build: Build, past: Past, rule: ModelRefresh = RULE) -> tuple[str, str]:
    state = _only(gate({"fct": rule}, build, past))
    return state.state, state.why


def test_a_model_waits_only_when_that_is_certain() -> None:
    waits = gate({"fct": RULE}, _build(), _past())
    assert (waits.held, waits.due) == ((MODEL,), frozenset())
    assert waits.holds(_manifest()).held == {MODEL: "fqn:p.fct,file:fct.sql"}

    arrived = _past(1, NOW - timedelta(hours=1))
    assert _why(_build(), arrived) == ("builds", "trigger_met")
    missing = replace(_build(), inventory=Unloaded())
    assert _why(missing, _past()) == ("builds", "not_built_before")
    changed = replace(_past(), definitions={MODEL: "other"})
    assert _why(_build(), changed) == ("builds", "project_changed")
    nothing = replace(_past(), progress={})
    assert _why(_build(), nothing) == ("builds", "project_changed")
    assert _why(_build(automatic=False), _past()) == ("builds", "not_automatic")


def test_a_time_of_day_rule_is_due_once_a_day() -> None:
    six = ModelRefresh(AtTime(time(6)))
    # 6:00 in New York is 10:00 UTC, five hours before now.
    assert _why(_build(), _past(6 / 24), six) == ("builds", "trigger_met")
    assert _why(_build(), _past(4 / 24), six) == ("waiting", "trigger_not_met")


@pytest.mark.parametrize(
    ("change", "why"),
    [
        ({"keeps_state": False}, "no_state"),
        ({"comparable": False}, "unreadable_settings"),
        (
            {
                "manifest": {
                    **_manifest(),
                    "selectors": {"nightly": {"default": True}},
                }
            },
            "default_selector",
        ),
        ({"manifest": _manifest("table", _hook("{{ results }}"))}, "results_hook"),
        ({"manifest": _manifest("view")}, "not_stored"),
        (
            {"manifest": _manifest("incremental", incremental_strategy="microbatch")},
            "not_stored",
        ),
    ],
)
def test_a_rule_that_cannot_be_kept_is_not_applied_and_says_why(
    change: dict[str, object], why: str
) -> None:
    build = Build(**{**_build().__dict__, **change})  # pyright: ignore[reportArgumentType]  # one field differs
    found = gate({"fct": RULE}, build, _past())
    assert (_only(found).state, _only(found).why) == ("not_applied", why)
    assert not found.held
    assert found.problems
    # A model that an earlier build left waiting is built now.
    assert not found.due
    assert gate({"fct": RULE}, build, _past(held=True)).due == {MODEL}


def test_an_incremental_model_needs_the_days_it_reads_again() -> None:
    build = _build(_manifest("incremental"))
    rule = replace(RULE, reread_days=None)
    assert _why(build, _past(), rule) == ("not_applied", "reread_unknown")
    assert _why(build, _past()) == ("waiting", "trigger_not_met")


def test_a_hook_can_say_it_copes_with_partial_builds() -> None:
    hook = _hook(f"{PARTIAL_BUILDS} {{{{ results }}}}")
    assert _why(_build(_manifest("table", hook)), _past())[0] == "waiting"


def test_a_rule_for_a_model_that_is_gone_says_so() -> None:
    found = _only(gate({"gone": RULE}, _build(), _past()))
    assert (found.id, found.state, found.why) == (None, "not_applied", "unknown_model")


@pytest.mark.parametrize("automatic", [True, False])
def test_no_build_of_any_kind_skips_rows_over_a_long_gap(automatic: bool) -> None:
    build = _build(_manifest("incremental"), automatic=automatic)
    late = _past(4, NOW - timedelta(hours=1))
    stopped = gate({"fct": RULE}, build, late)
    assert _only(stopped).why == "gap_too_long"
    assert stopped.held == (MODEL,)
    assert stopped.stopped()

    safe = _manifest("incremental", meta={"history_rebuildable": True})
    rebuilt = gate({"fct": RULE}, replace(build, manifest=safe), late)
    assert (rebuilt.rebuild, rebuilt.held) == ((MODEL,), ())
    # An ordinary build of it would leave the rows out.
    assert MODEL in rebuilt.holds(safe).later

    never = replace(late, progress={})
    assert _why(build, never) == ("stopped", "last_read_unknown")
    # A build that reads all history again leaves nothing out.
    whole = replace(build, refresh=True, automatic=False)
    assert _why(whole, late) == ("builds", "not_automatic")
    protected = _manifest("incremental", full_refresh=False)
    assert _why(replace(whole, manifest=protected), late)[0] == "stopped"


def test_a_gap_leaves_room_for_the_build_itself() -> None:
    """SQL that counts back from now does so when its model runs, which can be
    hours after the build began."""
    build = _build(_manifest("incremental"))
    arrived = NOW - timedelta(hours=1)
    assert _why(build, _past(3 - 3 / 24, arrived)) == ("stopped", "gap_too_long")
    assert _why(build, _past(3 - 5 / 24, arrived)) == ("builds", "trigger_met")


def test_a_lost_record_stops_an_incremental_model_whose_rule_is_not_applied() -> None:
    lost = replace(_past(), progress={})
    build = _build(_manifest("incremental"))
    no_days = replace(RULE, reread_days=None)
    assert _why(build, lost, no_days) == ("stopped", "last_read_unknown")
    # It would otherwise be rebuilt whole by every build.
    safe = _manifest("incremental", meta={"history_rebuildable": True})
    stateless = replace(build, manifest=safe, keeps_state=False)
    assert _why(stateless, lost) == ("stopped", "no_state")
    assert _why(replace(_build(), keeps_state=False), lost)[0] == "not_applied"


def test_a_table_snowflake_does_not_list_may_still_be_there() -> None:
    manifest = _manifest("incremental")
    metadata = {**mapping(manifest["metadata"]), "adapter_type": "snowflake"}
    build = replace(
        _build({**manifest, "metadata": metadata}), inventory=Unloaded(tracked=True)
    )
    assert _why(build, _past()) == ("not_applied", "not_listed")
    late = _past(4, held=True)
    assert _why(build, late) == ("stopped", "gap_too_long")
    never = replace(_past(), progress={})
    assert _why(build, never) == ("builds", "not_built_before")


def test_the_gap_is_known_after_the_rule_is_removed() -> None:
    build = _build(_manifest("incremental"))
    past = _past(4)
    waiting = replace(past, progress=holding(past.progress, [MODEL], {MODEL: 3}))
    assert _only(gate({}, build, waiting)).why == "gap_too_long"
    short = holding(_past(1).progress, [MODEL], {MODEL: 3})
    assert gate({}, build, replace(past, progress=short)).due == {MODEL}
    # A model that never waited is Automatic: nothing here concerns it.
    assert not gate({}, build, past).states
    [limited] = gate({"fct": ModelRefresh(None, 30)}, build, past).states
    assert limited.state == "follows_loads"


def test_a_definition_covers_everything_upstream() -> None:
    before = {
        "nodes": {
            "model.p.a": {"raw_code": "select 1"},
            "model.p.b": {"raw_code": "x", "depends_on": {"nodes": ["model.p.a"]}},
            "model.p.c": {"raw_code": "y"},
        },
        "macros": {"macro.p.m": {"macro_sql": "one"}},
    }
    first = definitions(before, {"zone": "UTC"}, {})
    after = {**before, "nodes": {**before["nodes"], "model.p.a": {"raw_code": "2"}}}
    second = definitions(after, {"zone": "UTC"}, {})
    assert first["model.p.b"] != second["model.p.b"]
    assert first["model.p.c"] == second["model.p.c"]
    macro = {**before, "macros": {"macro.p.m": {"macro_sql": "two"}}}
    assert definitions(macro, {"zone": "UTC"}, {})["model.p.c"] != first["model.p.c"]
    assert definitions(before, {"zone": "EST"}, {})["model.p.c"] != first["model.p.c"]


def test_progress_survives_restarts_and_builds_by_an_older_toolkit(
    tmp_path: Path,
) -> None:
    env = {STATE_VARIABLE: str(tmp_path)}
    assert read_progress(env, "local") == {}
    kept = holding(_past().progress, [MODEL], {MODEL: 3})
    write_progress(env, "local", kept)
    assert read_progress(env, "local") == kept

    # The ledger alone knows of a later build, but not of what SQL.
    later = NOW.isoformat()
    ledger = {
        MODEL: Success(later, later, later, "run"),
        "model.p.new": Success(later, later, later, "run"),
    }
    found = known(kept, ledger)
    assert found[MODEL] == Progress(NOW, "", reread_days=3)
    write_progress(env, "local", found)
    assert read_progress(env, "local") == found
    _ = (tmp_path / "local" / "refresh.json").write_text("{")
    assert read_progress(env, "local") == {}


def test_a_limit_on_age_holds_nothing_back_and_is_still_reported() -> None:
    found = gate({"fct": ModelRefresh(None, max_age_hours=30)}, _build(), _past(days=9))

    [state] = found.states
    assert (state.state, state.why, state.problem) == (
        "follows_loads",
        "no_trigger",
        None,
    )
    assert state.read_at == NOW - timedelta(days=9)
    assert (found.held, found.due, found.rebuild) == ((), frozenset(), ())


def test_a_project_says_whether_it_could_hold_a_rule_before_it_has_one() -> None:
    hooked = _manifest("table", _hook("{{ report(results) }}"))

    assert gate({}, _build(), _past()).cannot_wait is None
    assert gate({}, _build(hooked), _past()).cannot_wait == ADVICE["results_hook"]
