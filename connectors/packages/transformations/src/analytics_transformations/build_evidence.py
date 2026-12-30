"""What a build did to each model, when, and why (ADR 0122).

A successful ``dbt_build`` run does not mean every model was built: a build
after loads leaves unchanged ones in place, and a failed one stops partway. So
each run reports one label, ``model_results``, on success and on failure
alike, that says for each model whether it was built, failed, was skipped or
was left unchanged. It holds IDs, times and reasons only: never SQL, a row, or
dbt's own messages. ``FORMAT`` changes when a reader must change.

A model's ``inputs`` are the raw datasets upstream of it that loaded since its
own last successful build, by the load marks ``dbt_after_loads`` compares, and
``since`` is when that build read them. A load in ``loads`` of one of those
datasets that ended after ``since`` is one the model is the first to include.
``inputs`` is None where the marks can't say.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import get_args

import dagster as dg
from analytics_client_config.run_tags import DATASET

from analytics_transformations.dbt_after_loads import TABLES, AfterLoads, Changes, Scope
from analytics_transformations.dbt_runs import NodeResult, Unloaded, results
from analytics_transformations.dbt_state import RELATION_TYPES, depends_on, descendants
from analytics_transformations.dbt_trigger import Run
from analytics_transformations.load_runs import LoadsBetween, no_loads
from analytics_transformations.manifest_values import (
    mapping,
    read_json,
    sequence,
    text,
)
from analytics_transformations.model_ledger import Ledger, Success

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

    read_at: datetime
    manifest: object
    inventory: Unloaded
    plan: AfterLoads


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


def upstream_sources(manifest: object, ids: Iterable[str]) -> dict[str, frozenset[str]]:
    """The sources each of ``ids`` reads, directly or through other nodes."""
    nodes = mapping(mapping(manifest)["nodes"])
    found: dict[str, frozenset[str]] = {}

    def sources(id_: str) -> frozenset[str]:
        if id_ not in found:
            found[id_] = frozenset()
            parents = depends_on(nodes[id_], "nodes") if id_ in nodes else []
            reads = {parent for parent in parents if parent.startswith("source.")}
            found[id_] = frozenset(reads).union(*map(sources, parents))
        return found[id_]

    return {id_: sources(id_) for id_ in ids}


def _inputs(
    sources: Collection[str], last: Success | None, now: Mapping[str, str]
) -> list[str] | None:
    if last is None:
        return None
    datasets: set[str] = set()
    for source in sources:
        changed = _changed(last.marks.get(source), now.get(source))
        if changed is None:
            return None
        datasets |= changed
    return sorted(datasets)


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
        }
        return Why(
            planned,
            {
                why: frozenset(descendants(planned.manifest, ids))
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


def _load(run: Run) -> dict[str, str | None]:
    dataset = run.tags.get(DATASET)
    return {
        "run": run.run_id,
        "job": run.job,
        "dataset": dataset.lower() if dataset else None,
        "ended_at": run.at.isoformat(),
    }


@dataclass(frozen=True)
class Evidence:
    """One run's report, and the ledger as the run leaves it."""

    report: Mapping[str, object]
    ledger: Ledger

    def metadata(self) -> dict[str, dg.MetadataValue]:
        return {LABEL: dg.MetadataValue.json(dict(self.report))}


# How far back a build looks for the loads it was the first to read.
LOADS_LOOKBACK = timedelta(days=7)


@dataclass(frozen=True)
class DagsterRun:
    """The run a build belongs to, and how it reads the loads before it."""

    run_id: str = ""
    loads: LoadsBetween = no_loads


@dataclass(frozen=True)
class _Models:
    """The entries of the nodes dbt reported, and the ledger after them."""

    entries: Sequence[Mapping[str, object]]
    ledger: Ledger

    def ids(self, *statuses: str) -> set[str]:
        return {str(each["id"]) for each in self.entries if each["status"] in statuses}

    def loads_since(self, before: Ledger, read_at: datetime) -> datetime | None:
        """The earliest instant a load read here first can have ended: the
        oldest read of a model with new input, or else the last build's."""
        reads = [str(each["since"]) for each in self.entries if each["inputs"]]
        latest = max((last.read_at for last in before.values()), default=None)
        since = min(reads) if reads else latest
        if since is None:
            return None
        return max(datetime.fromisoformat(since), read_at - LOADS_LOOKBACK)


def _models(
    planned: Planned, finished: Finished, ledger: Ledger, run_id: str
) -> _Models:
    nodes = mapping(mapping(planned.manifest)["nodes"])
    ran = {
        result.node: OUTCOMES[result.status]
        for result in finished.nodes
        if result.node.split(".")[0] in RELATION_TYPES
        and result.node in nodes
        and result.status in OUTCOMES
    }
    sources, why = upstream_sources(planned.manifest, ran), Why.of(planned)
    marks, kept = planned.inventory.loads, dict(ledger)
    entries: list[Mapping[str, object]] = []
    for id_, outcome in sorted(ran.items()):
        kind, last = _kind(nodes[id_]), ledger.get(id_)
        timing = finished.timings.get(id_, Timing())
        skipped = outcome == "skipped"
        entries.append(
            {
                "id": id_,
                "kind": kind,
                "status": outcome,
                **asdict(timing),
                "why": ["upstream_failed"] if skipped else why.reasons(id_, kind),
                "inputs": _inputs(sources[id_], last, marks),
                "since": last.read_at if last else None,
            }
        )
        if outcome == "built":
            ended = timing.ended_at or datetime.now(UTC).isoformat()
            seen = {each: marks[each] for each in sources[id_] if each in marks}
            kept[id_] = Success(ended, planned.read_at.isoformat(), run_id, seen)
    return _Models(entries, {id_: each for id_, each in kept.items() if id_ in nodes})


def contract() -> dict[str, object]:
    """What ``contract.json`` promises a reader of the label."""
    return {
        "label": LABEL,
        "format": FORMAT,
        "scopes": [*get_args(Scope), NOT_STARTED],
        "statuses": sorted(set(OUTCOMES.values())),
        "reasons": list(REASONS),
        "stored_kinds": list(STORED),
        "loads_lookback_days": LOADS_LOOKBACK.days,
    }


def not_started() -> dict[str, dg.MetadataValue]:
    """A run that failed before dbt wrote anything built nothing."""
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
        "loads_since": None,
        "loads": nothing,
    }
    return {LABEL: dg.MetadataValue.json(report)}


def evidence(
    planned: Planned, finished: Finished, ledger: Ledger, dagster: DagsterRun
) -> Evidence:
    """What the build did to each relation of the project."""
    models = _models(planned, finished, ledger, dagster.run_id)
    left = set(planned.plan.retained) if finished.complete else set[str]()
    unchanged = left - models.ids("built", "failed", "skipped")
    others = unchanged | models.ids("failed", "skipped")
    nodes = mapping(mapping(planned.manifest)["nodes"])
    since = models.loads_since(ledger, planned.read_at)
    loads = dagster.loads(since, planned.read_at) if since else ()
    report = {
        "format": FORMAT,
        "read_at": planned.read_at.isoformat(),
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
        "loads_since": since.isoformat() if since else None,
        "loads": [_load(run) for run in loads],
    }
    return Evidence(report, models.ledger)
