"""Hold one ``dbt_build`` to the refresh rules (ADR 0123): decide before dbt
starts, rebuild whole what an ordinary build would leave rows out of, and note
what each model read once it is built."""

from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime
from zoneinfo import ZoneInfo

from analytics_client_config import load

from analytics_transformations.build_evidence import Finished
from analytics_transformations.client_project import FULL_REFRESH
from analytics_transformations.dbt_after_loads import TABLES, seed_marks
from analytics_transformations.dbt_runs import Unloaded, Where, run_output
from analytics_transformations.dbt_settings import comparable, settings
from analytics_transformations.dbt_state import (
    manifest_nodes,
    model_selector,
    state_folder,
)
from analytics_transformations.load_runs import Refreshes
from analytics_transformations.manifest_values import mapping
from analytics_transformations.model_ledger import read_ledger
from analytics_transformations.refresh_gap import Through
from analytics_transformations.refresh_gate import Build, Gate, Past, gate
from analytics_transformations.refresh_progress import (
    Progress,
    Progresses,
    definitions,
    holding,
    known,
    read_progress,
    write_progress,
)
from analytics_transformations.refresh_rules import Now
from analytics_transformations.refresh_steps import (
    after_main,
    selectable,
    steps,
    unproven,
    unreached,
)


@dataclass(frozen=True)
class Parsed:
    """The project as this build found it."""

    manifest: object
    inventory: Unloaded


@dataclass(frozen=True)
class Asked:
    """When this build began to read, whether the sensor asked for it, and how
    it reads the refreshes that have succeeded."""

    at: datetime
    automatic: bool
    refreshes: Refreshes


@dataclass(frozen=True)
class Refresh:
    """What the rules decided for one build of ``manifest``, and what models
    had read before it. ``at`` is when this build began to read."""

    gate: Gate
    manifest: object
    at: datetime
    progress: Progresses
    definitions: Mapping[str, str]

    def stopped(self, *, publishing: bool) -> list[str]:
        """What to do about each model that had to be left as it was: of all,
        or, when ``publishing``, of those changed since they were last built."""
        if not publishing:
            return self.gate.stopped()
        last = {id_: each.definition for id_, each in self.progress.items()}
        now = self.definitions.items()
        return self.gate.stopped({id_ for id_, each in now if last.get(id_) != each})

    def begin(self, env: Mapping[str, str], where: Where) -> None:
        """Note what this build leaves waiting, before dbt writes anything: if
        a rule is then removed, its model's gap is still known."""
        held = (*self.gate.held, *self.gate.rebuild)
        found = holding(self.progress, held, self.gate.reread)
        write_progress(env, where.namespace, found)

    def finish(
        self, env: Mapping[str, str], where: Where, finished: Finished
    ) -> Finished:
        """Note each stored model that dbt has built so far, whatever became of
        the rest, and return ``finished`` with what it hasn't come to."""
        later = after_main(self.manifest, self.gate.rebuild, self.gate.held)
        rest = unreached(self.manifest, later, finished.nodes)
        known = finished.then(Finished(rest))
        failing = unproven(self.manifest, known.nodes)
        through = Through(self.manifest, self.gate.held, self.progress)
        states = self.gate.states
        stopped = {each.id for each in states if each.id and each.state == "stopped"}
        built = {
            id_: Progress(
                self.at,
                self.definitions[id_],
                reread_days=self.gate.reread.get(id_),
                through=through.of(id_),
                unproven=id_ in failing,
                stopped=tuple(sorted(stopped.intersection(through.of(id_)))),
            )
            for id_ in self._stored(known)
        }
        if built:
            now = read_progress(env, where.namespace)
            write_progress(env, where.namespace, {**now, **built})
        return known

    def _stored(self, finished: Finished) -> list[str]:
        nodes = manifest_nodes(self.manifest)
        return [
            result.node
            for result in finished.nodes
            if result.status == "success"
            and result.node.startswith("model.")
            and result.node in nodes
            and mapping(mapping(nodes[result.node])["config"])["materialized"] in TABLES
        ]

    def rebuild(
        self,
        env: Mapping[str, str],
        where: Where,
        inventory: Unloaded,
        did: Callable[[Finished], None],
    ) -> None:
        """Rebuild whole each model that needs it and build everything
        downstream, after the build that brought the rest up to date
        (``refresh_steps``). ``did`` gets what dbt reported of each step, a
        failed one included; raise as ``dbt_build`` does."""
        nodes = manifest_nodes(self.manifest)
        todo = steps(self.manifest, self.gate.rebuild, self.gate.held)
        for number, step in enumerate(todo):
            still = selectable(self.manifest, step.still)
            left_out = replace(inventory, holds=replace(inventory.holds, later=still))
            here = Where(
                where.project, where.namespace, where.target / f"step-{number}"
            )
            here.target.mkdir()
            passed = False
            try:
                _ = run_output(
                    env,
                    "build",
                    here,
                    *(["--full-refresh"] if step.whole else []),
                    *("--select", *(model_selector(nodes[id_]) for id_ in step.build)),
                    *("--indirect-selection", "eager", "--no-defer"),
                    *(["--exclude", *out] if (out := left_out.exclude()) else []),
                )
                passed = True
            finally:
                did(Finished.read(here.target, passed=passed))


def has_rules(env: Mapping[str, str], namespace: str) -> bool:
    """Whether a rule, or a wait that outlived one, bears on this build."""
    rules = load(env).dbt.model_refresh.values()
    waits = read_progress(env, namespace).values()
    return any(rule.trigger for rule in rules) or any(
        last.held or last.through for last in waits
    )


def decide(
    env: Mapping[str, str], where: Where, parsed: Parsed, asked: Asked
) -> Refresh:
    """What to do about each rule."""
    manifest = parsed.manifest
    client = load(env)
    rendered = settings(env, where)
    progress = known(
        read_progress(env, where.namespace), read_ledger(env, where.namespace)
    )
    defined = definitions(manifest, rendered, seed_marks(manifest, where.project))
    build = Build(
        manifest,
        parsed.inventory,
        Now(asked.at, ZoneInfo(client.reporting_time_zone)),
        asked.automatic,
        keeps_state=state_folder(env, where.namespace) is not None,
        comparable=comparable(rendered),
        refresh=env.get(FULL_REFRESH) == "true",
    )
    past = Past(progress, defined, asked.refreshes)
    found = gate(client.dbt.model_refresh, build, past)
    return Refresh(found, manifest, asked.at, progress, defined)
