"""What a build did to each model, when, and why (ADR 0122).

A successful ``dbt_build`` run does not mean every model was built: a build
after loads leaves unchanged ones in place, and a failed one stops partway. So
each run reports one label, ``model_results``, on success and on failure
alike, that says for each model whether it was built, failed, was skipped or
was left unchanged. It holds IDs, times and reasons only: never SQL, a row, or
dbt's own messages. ``FORMAT`` changes when a reader must change.

A model's ``loads`` are positions in the report's own ``loads``: those whose
data this build was the first of the model to include. ``loads_known`` says
whether that is all of them (``first_loads``). Nothing here is a guess.
"""

from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import get_args

import dagster as dg

from analytics_transformations.dbt_after_loads import TABLES, AfterLoads, Changes, Scope
from analytics_transformations.dbt_runs import NodeResult, Unloaded, results
from analytics_transformations.dbt_state import RELATION_TYPES, descendants
from analytics_transformations.first_loads import (
    LOOKBACK,
    First,
    Load,
    Loads,
    NewInput,
    Read,
    first,
    listed,
)
from analytics_transformations.input_data import Inputs, Reading
from analytics_transformations.load_runs import (
    LoadsSince,
    Refreshes,
    no_loads,
    no_refreshes,
)
from analytics_transformations.manifest_values import (
    mapping,
    read_json,
    sequence,
    text,
)
from analytics_transformations.model_ledger import Data, Ledger, Success
from analytics_transformations.refresh_gate import Gate
from analytics_transformations.refresh_report import Built, refresh_report
from analytics_transformations.refresh_steps import unproven

LABEL = "model_results"
FORMAT = 1
# The scope of a run that failed before it decided one.
NOT_STARTED = "not_started"
# dbt's words for a node's outcome, in this report's.
OUTCOMES = {
    "success": "built",
    "error": "failed",
    "fail": "failed",
    "partial success": "failed",
    "skipped": "skipped",
}
# Why a build chose a model, or left it out: ``Why`` and ``_models`` say each.
REASONS = (
    "always_builds",
    "new_load",
    "not_built_before",
    "project_changed",
    "refresh_rule",
    "unknown",
    "unknown_input",
    "upstream_failed",
    "whole_project",
)
# The kinds whose rows are written only when they are built.
STORED = (*TABLES, "seed", "snapshot")


@dataclass(frozen=True)
class Timing:
    """When dbt worked on a node. Each part is None where dbt gave none, as
    for a node it skipped: that is unknown, never zero."""

    started_at: str | None = None
    ended_at: str | None = None
    seconds: float | None = None


@dataclass(frozen=True)
class Planned:
    """What a build had decided, and read, before dbt wrote anything."""

    read: Read
    manifest: object
    inventory: Unloaded
    plan: AfterLoads
    # What the build did about each model's refresh rule (ADR 0123).
    refresh: Gate = field(default_factory=Gate)


@dataclass(frozen=True)
class Finished:
    """What dbt reported for each node, and how long each took. ``complete``
    is False when dbt stopped before it could say what it had done."""

    nodes: Sequence[NodeResult] = ()
    timings: Mapping[str, Timing] = field(default_factory=dict[str, Timing])
    complete: bool = True

    @staticmethod
    def read(target: Path, *, passed: bool) -> "Finished":
        """A build that passed with no result had nothing to run."""
        nodes = results(target)
        return Finished(nodes, _timings(target), passed or bool(nodes))

    def then(self, later: "Finished") -> "Finished":
        """This build and a further step of it, whose word on a node is last."""
        again = {node.node for node in later.nodes}
        return Finished(
            [*(node for node in self.nodes if node.node not in again), *later.nodes],
            {**self.timings, **later.timings},
            self.complete and later.complete,
        )


def _instant(value: object) -> str | None:
    """dbt's UTC times, always with their offset."""
    if not isinstance(value, str) or not value:
        return None
    try:
        found = datetime.fromisoformat(value)
    except ValueError:
        return None
    return (found if found.tzinfo else found.replace(tzinfo=UTC)).isoformat()


def _timing(result: Mapping[str, object]) -> Timing:
    phases = [mapping(phase) for phase in sequence(result.get("timing") or [])]
    starts = [at for phase in phases if (at := _instant(phase.get("started_at")))]
    ends = [at for phase in phases if (at := _instant(phase.get("completed_at")))]
    if not starts or not ends:
        return Timing()
    return Timing(min(starts), max(ends), _seconds(result.get("execution_time")))


def _seconds(value: object) -> float | None:
    if not isinstance(value, int | float) or isinstance(value, bool) or value < 0:
        return None
    return round(float(value), 3)


def _timings(target: Path) -> dict[str, Timing]:
    """Each node's times from ``run_results.json``; empty when dbt wrote none."""
    path = target / "run_results.json"
    if not path.is_file():
        return {}
    found = [mapping(item) for item in sequence(mapping(read_json(path))["results"])]
    return {text(result["unique_id"]): _timing(result) for result in found}


def _kind(node: object) -> str:
    entry = mapping(node)
    if entry["resource_type"] != "model":
        return text(entry["resource_type"])
    return str(mapping(entry.get("config") or {}).get("materialized") or "unknown")


def _pieces(mark: str) -> dict[str, str]:
    """A source's mark by raw dataset: ``db.dataset[.table]=...`` for each
    relation, then the rows of all of them. Rows that changed with no load
    leave no dataset to name."""
    relations, _, rows = mark.partition(";rows=")
    found: dict[str, str] = {}
    for piece in relations.split(","):
        name, _, value = piece.partition("=")
        parts = name.split(".")
        if len(parts) > 1:
            dataset = parts[1].lower()
            found[dataset] = f"{found.get(dataset, '')}{name}={value}"
    if len(found) == 1:
        return {dataset: f"{value};{rows}" for dataset, value in found.items()}
    return found


def _changed(before: str | None, now: str | None) -> set[str] | None:
    """The raw datasets that differ between two marks of a source."""
    if not before or not now:
        return None
    if before == now:
        return set()
    old, new = _pieces(before), _pieces(now)
    changed = {
        name for name in old.keys() | new.keys() if old.get(name) != new.get(name)
    }
    return changed or None


def _table(manifest: object, source: str) -> str:
    entry = mapping(mapping(mapping(manifest)["sources"])[source])
    return str(entry.get("identifier") or entry.get("name")).lower()


def _span(data: Data) -> Read:
    return Read(*map(datetime.fromisoformat, (data.after, data.by)))


def _new_inputs(
    manifest: object, inputs: Inputs, last: Success | None
) -> Sequence[NewInput] | None:
    """What a model's build includes of its sources that its last one did not,
    or None when the marks can't say. There is one for each pair of readings."""
    found: dict[tuple[Read, Read], dict[str, frozenset[str]]] = {}
    for source, spread in inputs.items():
        before = last.data(source) if last else None
        if before is None or spread is None:
            return None
        changed = _changed(before.newest.mark, spread.newest.mark)
        if changed is None:
            return None
        spans = _span(before.newest), _span(spread.newest)
        tables, name = found.setdefault(spans, {}), _table(manifest, source)
        for dataset in changed:
            tables[dataset] = tables.get(dataset, frozenset()) | {name}
    return [NewInput(*spans, tables) for spans, tables in found.items() if tables]


@dataclass(frozen=True)
class Why:
    """Why the build chose each node, from what it found changed."""

    planned: Planned
    downstream: Mapping[str, frozenset[str]]

    @staticmethod
    def of(planned: Planned) -> "Why":
        changes = planned.plan.changes or Changes()
        starts = {
            "new_load": changes.loads,
            "unknown_input": changes.unmarked,
            "project_changed": changes.project,
            "not_built_before": changes.missing,
            "always_builds": changes.varies,
            "refresh_rule": changes.due,
        }
        return Why(
            planned,
            {
                why: frozenset(descendants(planned.manifest, ids, changes.held))
                for why, ids in starts.items()
            },
        )

    def reasons(self, id_: str, kind: str) -> list[str]:
        plan = self.planned.plan
        if plan.changes is None:
            return ["whole_project"]
        found = {why for why, ids in self.downstream.items() if id_ in ids}
        if id_ in plan.changes.retest or id_ in plan.retained:
            # dbt found an edit in a node the marks alone would have left.
            found.add("project_changed")
        return sorted(found) or [self._selected(id_, kind)]

    def _selected(self, id_: str, kind: str) -> str:
        """A node nothing changed, that the build does not leave in place."""
        inventory = self.planned.inventory
        if id_ not in {*inventory.views, *inventory.present_tables}:
            return "not_built_before"
        return "always_builds" if kind not in TABLES else "unknown"


def _tests(nodes: Sequence[NodeResult]) -> dict[str, int]:
    found = [node.status for node in nodes if node.node.startswith(("test.", "unit_"))]
    return {
        "passed": found.count("pass") + found.count("success"),
        "warned": found.count("warn"),
        "failed": found.count("fail") + found.count("error"),
        "skipped": found.count("skipped"),
    }


def _load(load: Load) -> dict[str, str | None]:
    return {
        "run": load.run,
        "job": load.job,
        "ended_at": load.ended.isoformat() if load.ended else None,
    }


@dataclass(frozen=True)
class Evidence:
    """One run's report, and the ledger as the run leaves it."""

    report: Mapping[str, object]
    ledger: Ledger

    def metadata(self) -> dict[str, dg.MetadataValue]:
        return {LABEL: dg.MetadataValue.json(dict(self.report))}


@dataclass(frozen=True)
class DagsterRun:
    """The run a build belongs to, whether it is to publish a change, and how
    it reads the loads before it."""

    run_id: str = ""
    loads: LoadsSince = no_loads
    refreshes: Refreshes = no_refreshes
    publishing: bool = False


@dataclass(frozen=True)
class _Models:
    """The entries of the nodes dbt reported, and the ledger after them."""

    entries: Sequence[Mapping[str, object]]
    loads: Sequence[Load]
    ledger: Ledger

    def ids(self, *statuses: str) -> set[str]:
        return {str(each["id"]) for each in self.entries if each["status"] in statuses}


def _first_loads(
    new: Mapping[str, Sequence[NewInput] | None], read: Read, since: LoadsSince
) -> Mapping[str, First]:
    """The loads each model includes first, from one reading of the runs."""
    oldest = min(
        (each.last.after for every in new.values() for each in every or ()),
        default=None,
    )
    found = since(max(oldest, read.after - LOOKBACK)) if oldest else Loads()
    return {id_: first(each, found) for id_, each in new.items()}


def _named(first: First, loads: Sequence[Load]) -> dict[str, object]:
    at = {load.run: place for place, load in enumerate(loads)}
    named = sorted(at[load.run] for load in first.loads if load.run in at)
    return {
        "loads": named,
        "loads_known": first.known and len(named) == len(first.loads),
    }


def _success(inputs: Inputs, ended: str, span: tuple[str, str], run: str) -> Success:
    """The ledger's entry for a model this build built."""
    known = {source: each for source, each in inputs.items() if each}
    marks = {
        source: each.newest.mark
        for source, each in known.items()
        if each.newest == each.oldest and (each.newest.after, each.newest.by) == span
    }
    behind = {source: each for source, each in known.items() if source not in marks}
    return Success(ended, *span, run, marks, behind)


def _models(
    planned: Planned, finished: Finished, ledger: Ledger, dagster: DagsterRun
) -> _Models:
    nodes = mapping(mapping(planned.manifest)["nodes"])
    ran = {
        result.node: OUTCOMES[result.status]
        for result in finished.nodes
        if result.node.split(".")[0] in RELATION_TYPES
        and result.node in nodes
        and result.status in OUTCOMES
    }
    why, read = Why.of(planned), planned.read
    span = read.after.isoformat(), read.by.isoformat()
    marks, held = planned.inventory.loads, set(planned.plan.held)
    inputs = Reading(planned.manifest, marks, *span, held, ledger)
    new = {
        id_: _new_inputs(planned.manifest, inputs.of(id_), ledger.get(id_))
        for id_, outcome in ran.items()
        if outcome != "skipped"
    }
    firsts = _first_loads(new, read, dagster.loads)
    loads = listed(list(firsts.values()))
    # dbt said nothing of what a run it left unfinished did to the rest.
    kept = dict(ledger if finished.complete else untouched(planned, ledger))
    entries: list[Mapping[str, object]] = []
    for id_, outcome in sorted(ran.items()):
        kind, timing = _kind(nodes[id_]), finished.timings.get(id_, Timing())
        skipped = outcome == "skipped"
        entries.append(
            {
                "id": id_,
                "kind": kind,
                "status": outcome,
                **asdict(timing),
                "why": ["upstream_failed"] if skipped else why.reasons(id_, kind),
                # A skipped model includes nothing new.
                **_named(firsts.get(id_, First(known=True)), loads),
            }
        )
        if outcome == "built":
            ended = timing.ended_at or datetime.now(UTC).isoformat()
            kept[id_] = _success(inputs.of(id_), ended, span, dagster.run_id)
    present = {id_: each for id_, each in kept.items() if id_ in nodes}
    return _Models(entries, loads, present)


def untouched(planned: Planned, ledger: Ledger) -> Ledger:
    """The entries a build can't change: those of what it leaves in place."""
    left = set(planned.plan.retained)
    return {id_: each for id_, each in ledger.items() if id_ in left}


def contract() -> dict[str, object]:
    """What ``contract.json`` promises a reader of the label."""
    return {
        "label": LABEL,
        "format": FORMAT,
        "scopes": [*get_args(Scope), NOT_STARTED],
        "statuses": sorted(set(OUTCOMES.values())),
        "reasons": list(REASONS),
        "stored_kinds": list(STORED),
        "loads_lookback_days": LOOKBACK.days,
    }


def not_started() -> dict[str, dg.MetadataValue]:
    """A run that failed before dbt wrote anything built nothing. It has no
    ``cannot_wait``: it never got to look."""
    nothing: list[str] = []
    report: dict[str, object] = {
        "format": FORMAT,
        "read_at": None,
        "scope": NOT_STARTED,
        "complete": True,
        "models": nothing,
        "unchanged": nothing,
        "not_loaded": nothing,
        "last_built": {},
        "tests": _tests([]),
        "loads": nothing,
        "refresh": nothing,
    }
    return {LABEL: dg.MetadataValue.json(report)}


def evidence(
    planned: Planned, finished: Finished, ledger: Ledger, dagster: DagsterRun
) -> Evidence:
    """What the build did to each relation of the project."""
    models = _models(planned, finished, ledger, dagster)
    left = set(planned.plan.retained) if finished.complete else set[str]()
    others = left - models.ids("built", "failed", "skipped")
    # A model that waits for its rule isn't up to date, so it isn't unchanged.
    unchanged = others - set(planned.plan.held)
    others |= models.ids("failed", "skipped")
    nodes = mapping(mapping(planned.manifest)["nodes"])
    built = Built(
        models.ids("built"),
        unproven(planned.manifest, finished.nodes),
        models.ids("failed", "skipped"),
    )
    report = {
        "format": FORMAT,
        "read_at": planned.read.after.isoformat(),
        "scope": planned.plan.scope,
        "complete": finished.complete,
        "models": models.entries,
        "unchanged": sorted(unchanged),
        "not_loaded": sorted(planned.inventory.models),
        "last_built": {
            id_: ledger[id_].built_at
            for id_ in sorted(others & ledger.keys())
            if _kind(nodes[id_]) in STORED
        },
        "tests": _tests(finished.nodes),
        "loads": [_load(load) for load in models.loads],
        "refresh": refresh_report(planned.refresh, models.ledger, built, planned.read),
        "cannot_wait": planned.refresh.cannot_wait,
    }
    return Evidence(report, models.ledger)
