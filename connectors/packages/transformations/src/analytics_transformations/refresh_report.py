"""What a build says of each model's refresh rule, for a reader of its report
(ADR 0123). The rows a waiting model holds are as old as its last successful
read, so each entry gives that instant and, for every source upstream, when the
oldest data it holds had last been loaded. Both are as the build left them.

The job itself says which rules the code location holds, so a caller that wrote
one can check that it took effect without starting a build."""

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import get_args

from analytics_client_config.model_refresh import EVERY_DAY, AfterLoads, ModelRefresh

from analytics_transformations.first_loads import Read
from analytics_transformations.model_ledger import Ledger, Success
from analytics_transformations.refresh_gate import Gate
from analytics_transformations.refresh_states import State, Why

# The metadata of ``dbt_build`` that says which rules it holds. A code location
# too old to hold one has no such entry; one with no rule has an empty one.
HELD_RULES = "model_refresh"


def _loaded_at(mark: str) -> str | None:
    """The oldest of the last loads a source's mark names, one per raw
    dataset: ``db.dataset=<dlt load id>:<count>``. dlt's id is its start in
    seconds. None when any part of the mark is not one."""
    found: list[datetime] = []
    for piece in mark.partition(";rows=")[0].split(","):
        load = piece.partition("=")[2].partition(":")[0]
        try:
            found.append(datetime.fromtimestamp(float(load), UTC))
        except (ValueError, OverflowError, OSError):
            return None
    return min(found).isoformat()


def _loaded(last: Success | None) -> dict[str, str | None]:
    if last is None:
        return {}
    sources = sorted({*last.marks, *last.behind})
    data = {source: last.data(source) for source in sources}
    return {
        source: _loaded_at(each.oldest.mark) for source, each in data.items() if each
    }


@dataclass(frozen=True)
class Built:
    """The models a build built, those of them a test failed, and those it
    came to and did not build."""

    ids: Collection[str]
    unproven: Collection[str] = ()
    failed: Collection[str] = ()

    @property
    def proven(self) -> set[str]:
        return set(self.ids).difference(self.unproven)


def refresh_report(
    gate: Gate, ledger: Ledger, built: Built, read: Read
) -> list[Mapping[str, object]]:
    """The entries, with ``ledger`` as this build left it. A model is still due
    when this build should have built it and didn't, or a test of it did not
    pass."""
    entries: list[Mapping[str, object]] = []
    for state in gate.states:
        rule = gate.rules.get(state.model)
        read_at = read.after if state.id in built.ids else state.read_at
        entries.append(
            {
                "model": state.model,
                "id": state.id,
                "state": state.state,
                "why": state.why,
                "rule": None if rule is None else _rule(rule),
                "waiting_for": list(state.waiting_for),
                "period": state.period,
                "still_due": state.state == "stopped"
                or state.id in built.failed
                or (state.state == "builds" and state.id not in built.proven),
                "read_at": read_at.isoformat() if read_at else None,
                "loaded": _loaded(ledger.get(state.id) if state.id else None),
                "problem": state.problem,
            }
        )
    return entries


def _rule(rule: ModelRefresh) -> dict[str, object]:
    trigger = rule.trigger
    if trigger is None:
        found: dict[str, object] = {}
    elif isinstance(trigger, AfterLoads):
        found = {"after": list(trigger.jobs)}
    else:
        found = {"at": trigger.at.strftime("%H:%M")}
        if trigger.weekdays != EVERY_DAY:
            found["weekdays"] = list(trigger.weekdays)
    limits = {"max_age_hours": rule.max_age_hours, "reread_days": rule.reread_days}
    return found | {key: value for key, value in limits.items() if value is not None}


def held_rules(rules: Mapping[str, ModelRefresh]) -> dict[str, object]:
    """The rules a code location was loaded with, as client.yaml writes them."""
    return {name: _rule(rule) for name, rule in sorted(rules.items())}


def refresh_contract() -> dict[str, object]:
    return {
        "states": sorted(get_args(State)),
        "whys": sorted(get_args(Why)),
        "job_metadata": HELD_RULES,
    }
