"""Which models an automatic build leaves waiting for their refresh rule, and
which it may not build at all (ADR 0123).

A model is held back only when all of this is certain: its rule can be kept, it
is in the warehouse, it is defined as when it last read, and nothing has made it
due since. Otherwise it is built. A rule that can't be kept safely is not
applied: its model builds after any load, as without one, and the report says
so. A build a person starts, or one of a commit, holds nothing back. One that
publishes a change goes by the rules, and so builds what the change touches.

An incremental model reads only so many days again. Once rows have waited
longer than that to reach it (``refresh_gap``), an ordinary build would leave
them out without an error, whoever starts it and whether or not the rule is
still there. Such a model is rebuilt whole where its project says that is safe,
and otherwise left as it is until a person decides. Models are decided after
those they read, since one that waits keeps new rows from the next.
"""

from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Literal

from analytics_client_config.model_refresh import AfterLoads, ModelRefresh

from analytics_transformations.dbt_runs import Holds, Unloaded
from analytics_transformations.dbt_state import (
    TOOLKIT_PACKAGE,
    descendants,
    manifest_nodes,
)
from analytics_transformations.manifest_values import mapping, text
from analytics_transformations.refresh_gap import (
    LONGEST_BUILD,
    Through,
    ancestors_first,
    caught_up,
    unread_since,
)
from analytics_transformations.refresh_progress import Progress, Progresses
from analytics_transformations.refresh_rules import Arrival, Now, Verdict, verdict
from analytics_transformations.refresh_steps import after_main, selectable

# A project's on-run-end hook that reads each node's result sees fewer of them
# when a model waits. One whose SQL holds this comment has said it copes.
PARTIAL_BUILDS = "{# reads partial builds #}"
# The states of a model that a build leaves as it is.
LEFT = ("waiting", "stopped")
State = Literal["builds", "waiting", "stopped", "not_applied", "follows_loads"]
Why = Literal[
    # builds
    "not_built_before",
    "project_changed",
    "trigger_met",
    "tests_not_passed",
    "read_stopped",
    "rule_removed",
    "not_automatic",
    # builds, by reading all history again, or stopped
    "gap_too_long",
    # waiting
    "trigger_not_met",
    # stopped
    "last_read_unknown",
    # follows_loads: a limit on age holds nothing back
    "no_trigger",
    # not_applied
    "default_selector",
    "incremental_downstream",
    "no_state",
    "not_listed",
    "not_stored",
    "reread_unknown",
    "results_hook",
    "unknown_model",
    "unreadable_settings",
]
# What a person must do, for each reason that leaves something undone.
ADVICE: Mapping[str, str] = {
    "gap_too_long": (
        "Rows waited longer to reach it than the days its SQL reads again, so an "
        "ordinary build would leave them out. If all its rows can be recreated, "
        "set meta: {history_rebuildable: true} on it and it is rebuilt whole. If "
        "its SQL reads further back, correct reread_days."
    ),
    "last_read_unknown": (
        "Nothing records when it last read, so an ordinary build might leave rows "
        "out. If all its rows can be recreated, set meta: {history_rebuildable: "
        "true} on it. Otherwise check its newest rows, take its rule out for one "
        "build, and put the rule back."
    ),
    "default_selector": "The project has a default selector, which a hold replaces.",
    "incremental_downstream": (
        "An incremental model downstream would get rows late, and nothing says "
        "how many days its SQL reads again. Give that model a rule with "
        "reread_days too."
    ),
    "no_state": "ANALYTICS_DBT_STATE_PATH is not set, so no last read is kept.",
    "not_listed": (
        "Dipper Connectors can't see its table on Snowflake, which hides one with "
        "a quoted name, in another database, or of a special kind."
    ),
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
    must build whatever has loaded, and ``rebuild`` those to rebuild whole,
    because an ordinary build would leave rows out."""

    states: Sequence[RuleState] = ()
    due: frozenset[str] = frozenset()
    rebuild: tuple[str, ...] = ()
    # How far back each ruled model reads, to remember if its rule goes.
    reread: Mapping[str, int | None] = field(default_factory=dict[str, int | None])
    # Why no model of this project could wait, with a rule or without one.
    cannot_wait: str | None = None
    # The rules it went by, by the model's name.
    rules: Mapping[str, ModelRefresh] = field(default_factory=dict[str, ModelRefresh])

    @property
    def held(self) -> tuple[str, ...]:
        """The models this build leaves as they are, start to finish."""
        return tuple(each.id for each in self.states if each.id and each.state in LEFT)

    def stopped(self, touched: Collection[str] | None = None) -> list[str]:
        """What a build a person started must fail for: they asked for all
        models, or only for those ``touched`` by the change they published."""
        return [
            each.problem or ""
            for each in self.states
            if each.state == "stopped" and (touched is None or each.id in touched)
        ]

    @property
    def problems(self) -> list[str]:
        return [each.problem for each in self.states if each.problem is not None]

    def holds(self, manifest: object) -> Holds:
        later = after_main(manifest, self.rebuild, self.held)
        return Holds(
            selectable(manifest, self.held),
            selectable(manifest, later),
            self.due.union(self.rebuild),
        )


@dataclass(frozen=True)
class Build:
    """What a build knows before it decides. ``automatic`` is one that loads
    or a published change asked for: only that one leaves a model waiting."""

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
_Rules = Mapping[str, ModelRefresh]
# How dbt stores a model of which every build reads all input rows again.
WHOLE = ("table", "view", "ephemeral")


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


def _late_downstream(id_: str, models: _Models, rules: _Rules, build: Build) -> bool:
    """Whether a model downstream could leave out, without a word, rows that
    this one hands over late: any whose stored rows a build only adds to,
    unless its own rule says how many days it reads again."""
    says = {
        models[name][0]
        for name, rule in rules.items()
        if name in models and _unsuited(models[name][1], rule) is None
    }
    nodes = manifest_nodes(build.manifest)
    after = descendants(build.manifest, [id_]) - {id_, *says}
    return any(
        _config(mapping(nodes[each])).get("materialized") not in WHOLE
        for each in after
        if each.startswith("model.") and each in nodes
    )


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
    # From when on this build may bring it rows that it hasn't read.
    unread: datetime | None
    # Whether a stopped model that it was built from has moved on since.
    behind: bool = False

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
    """A model's state, whether this build must build it whatever has loaded,
    and whether it is rebuilt whole."""

    state: RuleState
    due: bool = False
    rebuild: bool = False


def _unlisted(id_: str, last: Progress | None, build: Build) -> bool:
    """Whether a build made its table and Snowflake doesn't list it, as it
    doesn't every kind. It may be there, with rows a build would leave out."""
    kind = mapping(mapping(build.manifest)["metadata"]).get("adapter_type")
    listed = id_ in build.inventory.present_tables
    return last is not None and not listed and kind == "snowflake"


def _gone(model: _Model, build: Build) -> bool:
    listed = model.id in build.inventory.present_tables
    return not listed and not _unlisted(model.id, model.last, build)


def _gap(model: _Model, build: Build) -> Why | None:
    """Why an ordinary build of the model could leave rows out: they waited
    longer than its SQL reads again, or nobody knows how long."""
    if _config(model.node).get("materialized") != "incremental":
        return None
    full = _config(model.node).get("full_refresh") is not False
    if build.refresh and full:
        return None
    last = model.last
    if last is None or model.unread is None:
        return "last_read_unknown" if model.rule else None
    if not (model.rule or last.held or model.unread < last.read_at):
        # No rule ever bore on it, and nothing it reads has waited.
        return None
    days = model.rule.reread_days if model.rule else None
    days = days or last.reread_days
    if days is None:
        return "gap_too_long" if model.unread < last.read_at else None
    late = build.now.at + LONGEST_BUILD - model.unread >= timedelta(days=days)
    return "gap_too_long" if late else None


def _built(model: _Model, build: Build, why: Why) -> _Decided:
    """A model that is to be built, unless that could leave rows out."""
    gap = _gap(model, build)
    if gap is None or _gone(model, build):
        return _Decided(model.says("builds", why), due=True)
    if _rebuildable(model.node):
        return _Decided(model.says("builds", "gap_too_long"), rebuild=True)
    return _Decided(model.says("stopped", gap))


def _waits(model: _Model, build: Build, past: Past) -> RuleState | None:
    """The state of a model with nothing to build for, or None."""
    trigger = model.rule.trigger if model.rule else None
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
    if _gone(model, build):
        return _built(model, build, "not_built_before")
    if model.last is None or model.last.definition != past.definitions.get(model.id):
        return _built(model, build, "project_changed")
    if model.last.unproven:
        return _built(model, build, "tests_not_passed")
    if model.behind:
        return _built(model, build, "read_stopped")
    waiting = _waits(model, build, past)
    return _Decided(waiting) if waiting else _built(model, build, "trigger_met")


def _unapplied(model: _Model, build: Build, why: Why) -> _Decided:
    """A rule that can't be kept leaves its model to build after any load, and
    now if an earlier build left it waiting. One that may lack rows, since
    nothing says when it last read, stops all the same."""
    last, unread = model.last, model.unread
    not_applied = _Decided(model.says("not_applied", why))
    if last and not (last.held or (unread and unread < last.read_at)):
        return not_applied
    found = _built(model, build, why)
    if found.due:
        return replace(not_applied, due=last is not None and last.held)
    if why == "no_state":
        # Without a record, it would be rebuilt whole by every build.
        return _Decided(model.says("stopped", why))
    return found


@dataclass(frozen=True)
class _Project:
    """The models by name, the rules that hold one back, and why none could."""

    models: _Models
    rules: _Rules
    problem: Why | None
    build: Build
    past: Past

    def _problem(
        self, id_: str, node: Mapping[str, object], rule: ModelRefresh
    ) -> Why | None:
        found = self.problem or _unsuited(node, rule)
        if found is None and _unlisted(id_, self.past.progress.get(id_), self.build):
            return "not_listed"
        if found is None and _late_downstream(id_, self.models, self.rules, self.build):
            return "incremental_downstream"
        return found

    def decide(self, name: str, through: Through) -> _Decided | None:
        """What to do about one model, or None where no rule or wait of its
        own or of a model it reads bears on it."""
        id_, node = self.models[name]
        last, rule = self.past.progress.get(id_), self.rules.get(name)
        now = through.of(id_)
        unread = unread_since(last, now) if last else None
        behind = last is not None and caught_up(last, now)
        model = _Model(name, id_, node, rule, last, unread, behind)
        if rule is not None:
            problem = self._problem(id_, node, rule)
            if problem is not None:
                return _unapplied(model, self.build, problem)
            return _ruled(model, self.build, self.past)
        if last is not None and last.held:
            return _built(model, self.build, "rule_removed")
        if _gap(model, self.build) is None:
            return None
        found = _built(model, self.build, "gap_too_long")
        return None if found.due else found

    def all(self) -> list[_Decided]:
        """Every model, each after those it reads: one that is left as it is
        keeps the rows it lacks from the next."""
        names = {id_: name for name, (id_, _) in self.models.items()}
        held: set[str] = set()
        through = Through(self.build.manifest, held, self.past.progress)
        found: list[_Decided] = []
        for id_ in ancestors_first(self.build.manifest, names):
            each = self.decide(names[id_], through)
            if each is None:
                continue
            found.append(each)
            if each.state.state in LEFT:
                held.add(id_)
        return found


def _limited(
    models: _Models, rules: _Rules, past: Past, but: set[str]
) -> list[_Decided]:
    """Models whose rule only limits their age. It holds nothing back, but
    someone has to be able to see how old their data is."""
    found: list[_Decided] = []
    for name in sorted(rules.keys() - but):
        if rules[name].trigger is None and name in models:
            id_, node = models[name]
            last = past.progress.get(id_)
            model = _Model(name, id_, node, rules[name], last, None)
            found.append(_Decided(model.says("follows_loads", "no_trigger")))
    return found


def gate(rules: _Rules, build: Build, past: Past) -> Gate:
    """Decide for every model with a rule, and every one that still lacks rows
    after a rule was removed."""
    whole = _project_problem(build)
    cannot_wait = ADVICE[whole] if whole else None
    waited = any(last.held or last.through for last in past.progress.values())
    if not rules and not waited:
        return Gate(cannot_wait=cannot_wait)
    models = _models(build.manifest)
    ruled = {name: rule for name, rule in sorted(rules.items()) if rule.trigger}
    found = _Project(models, ruled, whole, build, past).all()
    found += [
        _Decided(RuleState(name, None, "not_applied", "unknown_model"))
        for name in ruled
        if name not in models
    ]
    found += _limited(models, rules, past, {each.state.model for each in found})
    return Gate(
        sorted((each.state for each in found), key=lambda state: state.model),
        frozenset(each.state.id for each in found if each.due and each.state.id),
        tuple(each.state.id for each in found if each.rebuild and each.state.id),
        {models[name][0]: ruled[name].reread_days for name in ruled if name in models},
        cannot_wait,
        rules,
    )
