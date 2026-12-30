"""What a build says of each model's refresh rule, for a reader of its report
(ADR 0123). The rows a waiting model holds are as old as its last successful
read, so each entry gives that instant and, for every source upstream, when the
data it read then had last been loaded."""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import get_args

from analytics_transformations.model_ledger import Ledger
from analytics_transformations.refresh_gate import RuleState, State, Why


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


def refresh_report(
    states: Sequence[RuleState], ledger: Ledger
) -> list[Mapping[str, object]]:
    """The entries, with ``ledger`` as it was before the build."""
    entries: list[Mapping[str, object]] = []
    for state in states:
        last = ledger.get(state.id) if state.id else None
        marks: Mapping[str, str] = last.marks if last else {}
        entries.append(
            {
                "model": state.model,
                "id": state.id,
                "state": state.state,
                "why": state.why,
                "waiting_for": list(state.waiting_for),
                "period": state.period,
                "read_at": state.read_at.isoformat() if state.read_at else None,
                "loaded": {
                    source: _loaded_at(mark) for source, mark in sorted(marks.items())
                },
                "problem": state.problem,
            }
        )
    return entries


def refresh_contract() -> dict[str, object]:
    return {"states": sorted(get_args(State)), "whys": sorted(get_args(Why))}
