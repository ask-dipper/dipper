"""Which models an automatic build leaves waiting for their refresh rule, and
which it may not build at all (ADR 0123).

A model is held back only when all of this is certain: its rule can be kept, it
is in the warehouse, it is defined as when it last read, and nothing has made it
due since. Otherwise it is built. A rule that can't be kept safely is not
applied: its model builds after any load, as without one, and the report says
so. A build a person starts, or one of a commit, holds nothing back.

An incremental model reads only so many days again. Once it has waited longer
than that, an ordinary build would leave rows out without an error, whoever
starts it and whether or not the rule is still there. Such a model is rebuilt
whole where its project says that is safe, and otherwise left as it is until a
person decides.
"""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal

from analytics_client_config.model_refresh import AfterLoads, ModelRefresh

from analytics_transformations.dbt_runs import Holds, Unloaded
from analytics_transformations.dbt_state import TOOLKIT_PACKAGE, selector
from analytics_transformations.manifest_values import mapping, text
from analytics_transformations.refresh_progress import Progress, Progresses
from analytics_transformations.refresh_rules import Arrival, Now, Verdict, verdict

# A project's on-run-end hook that reads each node's result sees fewer of them
# when a model waits. One whose SQL holds this comment has said it copes.
PARTIAL_BUILDS = "{# reads partial builds #}"
State = Literal["builds", "waiting", "stopped", "not_applied"]
Why = Literal[
    # builds
    "not_built_before",
    "project_changed",
    "trigger_met",
    "rule_removed",
    "not_automatic",
    # builds, by reading all history again, or stopped
    "gap_too_long",
    # waiting
    "trigger_not_met",
    # stopped
    "last_read_unknown",
    # not_applied
    "default_selector",
    "no_state",
    "not_stored",
    "reread_unknown",
    "results_hook",
    "unknown_model",
    "unreadable_settings",
]
# What a person must do, for each reason that leaves something undone.
ADVICE: Mapping[str, str] = {
    "gap_too_long": (
        "It has waited longer than the days its SQL reads again, so an ordinary "
        "build would leave rows out. If all its rows can be recreated, set meta: "
        "{history_rebuildable: true} on it and it is rebuilt whole. If its SQL "
        "reads further back, correct reread_days."
    ),
    "last_read_unknown": (
        "Nothing records when it last read, so an ordinary build might leave rows "
        "out. If all its rows can be recreated, set meta: {history_rebuildable: "
        "true} on it. Otherwise check its newest rows, take its rule out for one "
        "build, and put the rule back."
    ),
    "default_selector": "The project has a default selector, which a hold replaces.",
    "no_state": "ANALYTICS_DBT_STATE_PATH is not set, so no last read is kept.",
    "not_stored": "Only a table or an ordinary incremental model can wait.",
    "reread_unknown": "It is incremental and its rule gives no reread_days.",
    "results_hook": (
        "An on-run-end hook reads the run's results, and a build that leaves a "
        f"model waiting has fewer. Once the hook allows for that, put "
        f"{PARTIAL_BUILDS} in its SQL."
    ),
    "unknown_model": "The project has no enabled model with this name.",
    "unreadable_settings": (
        "The project reads a variable whose name only dbt can work out, or sets a "
        "flag such as warn_error, so its builds can't be compared or narrowed."
    ),
}


@dataclass(frozen=True)
class RuleState:
    """What one build did about one model's rule, or about a wait that
    outlived it. ``read_at`` is from when the model's data is, before this
    build, and None when nothing records it."""

    model: str
    id: str | None
    state: State
    why: Why
    waiting_for: tuple[str, ...] = ()
    period: str | None = None
    read_at: datetime | None = None

    @property
    def problem(self) -> str | None:
        """What a person should look at, or None."""
        wrong = self.state in ("stopped", "not_applied")
        return f"{self.model}: {ADVICE[self.why]}" if wrong else None


@dataclass(frozen=True)
class Gate:
    """The state of every rule. ``due`` are the models an automatic build
    must build whatever has loaded, and ``rebuild`` those to rebuild whole
    before it, because an ordinary build would leave rows out."""

    states: Sequence[RuleState] = ()
    due: frozenset[str] = frozenset()
    rebuild: tuple[str, ...] = ()
    # How far back each ruled model reads, to remember while it waits.
    reread: Mapping[str, int | None] = field(default_factory=dict[str, int | None])

    @property
    def held(self) -> tuple[str, ...]:
        """The models this build leaves as they are, start to finish."""
        left = ("waiting", "stopped")
        return tuple(each.id for each in self.states if each.id and each.state in left)

    @property
    def stopped(self) -> list[str]:
        """What a build a person started must fail for: they asked for all."""
        return [each.problem or "" for each in self.states if each.state == "stopped"]

    @property
    def problems(self) -> list[str]:
        return [each.problem for each in self.states if each.problem is not None]

    def holds(self, manifest: object) -> Holds:
        """A model to rebuild whole is kept out of the ordinary build too, which
        would leave rows out of it."""
        nodes = mapping(mapping(manifest)["nodes"])
        out = (*self.held, *self.rebuild)
        return Holds({id_: selector(nodes[id_]) for id_ in out}, self.due)


@dataclass(frozen=True)
class Build:
    """What a build knows before it decides. ``automatic`` is one the sensor
    asked for: only that one leaves a model waiting."""

    manifest: object
    inventory: Unloaded
    now: Now
    automatic: bool
    keeps_state: bool = True
    # Whether every setting that renders the project can be compared.
    comparable: bool = True
    # It reads all history again, of each model that allows it.
    refresh: bool = False


@dataclass(frozen=True)
class Past:
    """What earlier runs left: each model's progress, its definition now, and
    a way to read the refreshes that have succeeded."""

    progress: Progresses
    definitions: Mapping[str, str]
    arrivals: Callable[[Sequence[str], datetime], Sequence[Arrival]]


_Models = Mapping[str, tuple[str, Mapping[str, object]]]


def _models(manifest: object) -> _Models:
    """Each model of the project by the name a rule gives it. A client's own
    model hides one a package has under the same name, as ``ref`` does."""
    root = mapping(manifest)
    project = mapping(root["metadata"]).get("project_name")
    found: dict[str, tuple[str, dict[str, object]]] = {}
    for id_, value in mapping(root["nodes"]).items():
        node = mapping(value)
        if node["resource_type"] != "model" or node.get("version") is not None:
            continue
        name = text(node["name"])
        if name not in found or node.get("package_name") == project:
            found[name] = (id_, node)
    return found


def _config(node: Mapping[str, object]) -> dict[str, object]:
    return mapping(node.get("config") or {})


def _results_hook(node: object) -> bool:
    entry = mapping(node)
    return (
        entry["resource_type"] == "operation"
        and "on-run-end" in text(entry["name"])
        and entry.get("package_name") != TOOLKIT_PACKAGE
        and PARTIAL_BUILDS not in str(entry.get("raw_code") or "")
    )


def _project_problem(build: Build) -> Why | None:
    """Why no model of the project can be held back safely."""
    root = mapping(build.manifest)
    if not build.keeps_state:
        return "no_state"
    if not build.comparable:
        return "unreadable_settings"
    selectors = mapping(root.get("selectors") or {}).values()
    if any(mapping(found).get("default") for found in selectors):
        return "default_selector"
    if any(map(_results_hook, mapping(root["nodes"]).values())):
        return "results_hook"
    return None


def _unsuited(node: Mapping[str, object], rule: ModelRefresh) -> Why | None:
    config = _config(node)
    kind = config.get("materialized")
    if kind == "incremental" and config.get("incremental_strategy") != "microbatch":
        return "reread_unknown" if rule.reread_days is None else None
    return None if kind == "table" else "not_stored"


def _rebuildable(node: Mapping[str, object]) -> bool:
    """Whether the project says all of the model's rows can be recreated, and
    lets a full refresh do it (``history_refresh``)."""
    config = _config(node)
    meta = mapping(config.get("meta") or {})
    allowed = config.get("full_refresh") is not False
    return allowed and meta.get("history_rebuildable") is True


@dataclass(frozen=True)
class _Model:
    name: str
    id: str
    node: Mapping[str, object]
    rule: ModelRefresh | None
    last: Progress | None

    @property
    def read(self) -> datetime | None:
        return self.last.read_at if self.last else None

    def says(self, state: State, why: Why, found: Verdict | None = None) -> RuleState:
        waits = found or Verdict()
        return RuleState(
            self.name, self.id, state, why, waits.waiting_for, waits.period, self.read
        )


@dataclass(frozen=True)
class _Decided:
    """A model's state, and whether it is rebuilt whole first."""

    state: RuleState
    rebuild: bool = False


def _gap(model: _Model, build: Build) -> Why | None:
    """Why an ordinary build of the model could leave rows out: it waited
    longer than its SQL reads again, or nobody knows how long it waited."""
    if _config(model.node).get("materialized") != "incremental":
        return None
    full = _config(model.node).get("full_refresh") is not False
    if build.refresh and full:
        return None
    if model.last is None:
        return "last_read_unknown" if model.rule and model.rule.trigger else None
    days = model.rule.reread_days if model.rule else None
    if days is None:
        days = model.last.reread_days if model.last.held else None
    waited = build.now.at - model.last.read_at
    return "gap_too_long" if days and waited >= timedelta(days=days) else None


def _built(model: _Model, build: Build, why: Why) -> _Decided:
    """A model that is to be built, unless that could leave rows out."""
    gap = _gap(model, build)
    if gap is None or model.id not in build.inventory.present_tables:
        return _Decided(model.says("builds", why))
    if _rebuildable(model.node):
        return _Decided(model.says("builds", "gap_too_long"), rebuild=True)
    return _Decided(model.says("stopped", gap))


def _waits(model: _Model, build: Build, past: Past) -> RuleState | None:
    """The state of a model with nothing to build for, or None."""
    assert model.rule is not None
    trigger = model.rule.trigger
    if trigger is None or model.last is None:
        return None
    since = model.last.read_at
    arrivals = (
        past.arrivals(trigger.jobs, since) if isinstance(trigger, AfterLoads) else ()
    )
    found = verdict(trigger, build.now, arrivals, since)
    if found.due:
        return None
    return model.says("waiting", "trigger_not_met", found)


def _ruled(model: _Model, build: Build, past: Past) -> _Decided:
    if not build.automatic:
        return _built(model, build, "not_automatic")
    if model.id not in build.inventory.present_tables:
        return _built(model, build, "not_built_before")
    last = model.last.definition if model.last else None
    if last is None or last != past.definitions.get(model.id):
        return _built(model, build, "project_changed")
    waiting = _waits(model, build, past)
    return _Decided(waiting) if waiting else _built(model, build, "trigger_met")


def _unapplied(model: _Model, build: Build, why: Why) -> _Decided:
    """A rule that can't be kept leaves its model to build after any load, and
    now if an earlier build left it waiting."""
    if model.last is None or not model.last.held:
        return _Decided(model.says("not_applied", why))
    gap = _gap(model, build)
    if gap is not None and model.id in build.inventory.present_tables:
        return _Decided(model.says("stopped", gap))
    return _Decided(model.says("not_applied", why))


def _after_removal(
    models: _Models, rules: Mapping[str, ModelRefresh], build: Build, past: Past
) -> list[_Decided]:
    """Models that an earlier build held back and whose rule is gone."""
    return [
        _built(_Model(name, id_, node, None, last), build, "rule_removed")
        for name, (id_, node) in models.items()
        if name not in rules
        and (last := past.progress.get(id_)) is not None
        and last.held
    ]


def gate(rules: Mapping[str, ModelRefresh], build: Build, past: Past) -> Gate:
    """Decide for every model with a rule, and every one still waiting after
    its rule was removed. A rule with a limit on age alone holds nothing."""
    models = _models(build.manifest)
    ruled = {name: rule for name, rule in sorted(rules.items()) if rule.trigger}
    whole = _project_problem(build)
    found: list[_Decided] = []
    for name, rule in ruled.items():
        if name not in models:
            missing = RuleState(name, None, "not_applied", "unknown_model")
            found.append(_Decided(missing))
            continue
        id_, node = models[name]
        model = _Model(name, id_, node, rule, past.progress.get(id_))
        problem = whole or _unsuited(node, rule)
        found.append(
            _ruled(model, build, past)
            if problem is None
            else _unapplied(model, build, problem)
        )
    found += _after_removal(models, ruled, build, past)
    held = {id_ for id_, last in past.progress.items() if last.held}
    rebuild = tuple(each.state.id for each in found if each.rebuild and each.state.id)
    return Gate(
        [each.state for each in found],
        frozenset(
            each.state.id
            for each in found
            if each.state.id
            and each.state.id not in rebuild
            and (
                each.state.state == "builds"
                or (each.state.state == "not_applied" and each.state.id in held)
            )
        ),
        rebuild,
        {models[name][0]: ruled[name].reread_days for name in ruled if name in models},
    )
