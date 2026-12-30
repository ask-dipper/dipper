"""Hold one ``dbt_build`` to the refresh rules (ADR 0123): decide before dbt
starts, rebuild whole what an ordinary build would leave rows out of, and note
what each model read once it is built."""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from zoneinfo import ZoneInfo

from analytics_client_config import load

from analytics_transformations.build_evidence import Finished
from analytics_transformations.client_project import FULL_REFRESH
from analytics_transformations.dbt_after_loads import TABLES, seed_marks
from analytics_transformations.dbt_runs import Unloaded, Where, run_output
from analytics_transformations.dbt_settings import comparable, settings
from analytics_transformations.dbt_state import manifest_nodes, selector, state_folder
from analytics_transformations.load_runs import Refreshes
from analytics_transformations.manifest_values import mapping
from analytics_transformations.model_ledger import read_ledger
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


@dataclass(frozen=True)
class Refresh:
    """What the rules decided for one build, and what models had read before
    it. ``at`` is when this build began to read."""

    gate: Gate
    at: datetime
    progress: Progresses
    definitions: Mapping[str, str]

    def begin(self, env: Mapping[str, str], where: Where) -> None:
        """Note what this build leaves waiting, before dbt writes anything: if
        a rule is then removed, its model's gap is still known."""
        held = (*self.gate.held, *self.gate.rebuild)
        found = holding(self.progress, held, self.gate.reread)
        write_progress(env, where.namespace, found)

    def finish(
        self, env: Mapping[str, str], where: Where, finished: Finished, manifest: object
    ) -> None:
        """Note each stored model that dbt built, whatever became of the rest."""
        nodes = manifest_nodes(manifest)
        built = {
            result.node: Progress(self.at, self.definitions[result.node])
            for result in finished.nodes
            if result.status == "success"
            and result.node in nodes
            and result.node.startswith("model.")
            and mapping(mapping(nodes[result.node])["config"])["materialized"] in TABLES
        }
        if built:
            now = read_progress(env, where.namespace)
            write_progress(env, where.namespace, {**now, **built})


def has_rules(env: Mapping[str, str], namespace: str) -> bool:
    """Whether a rule, or a wait that outlived one, bears on this build."""
    rules = load(env).dbt.model_refresh.values()
    waits = read_progress(env, namespace).values()
    return any(rule.trigger for rule in rules) or any(last.held for last in waits)


def decide(
    env: Mapping[str, str],
    where: Where,
    manifest: object,
    inventory: Unloaded,
    *,
    at: datetime,
    automatic: bool,
    refreshes: Refreshes,
) -> Refresh:
    """What to do about each rule. ``at`` is when the build began to read."""
    client = load(env)
    rendered = settings(env, where)
    progress = known(
        read_progress(env, where.namespace), read_ledger(env, where.namespace)
    )
    defined = definitions(manifest, rendered, seed_marks(manifest, where.project))
    build = Build(
        manifest,
        inventory,
        Now(at, ZoneInfo(client.reporting_time_zone)),
        automatic,
        keeps_state=state_folder(env, where.namespace) is not None,
        comparable=comparable(rendered),
        refresh=env.get(FULL_REFRESH) == "true",
    )
    past = Past(progress, defined, refreshes)
    found = gate(client.dbt.model_refresh, build, past)
    return Refresh(found, at, progress, defined)


def rebuild(
    env: Mapping[str, str],
    where: Where,
    manifest: object,
    inventory: Unloaded,
    models: Sequence[str],
    did: Callable[[Finished], None],
) -> None:
    """Rebuild ``models`` whole, after the build that brought what they read
    up to date, and then build what reads them. ``did`` gets what dbt reported
    of each step, a failed one included; raise as ``dbt_build`` does."""
    nodes = manifest_nodes(manifest)
    chosen = [selector(nodes[id_]) for id_ in models]
    held = {
        id_: each for id_, each in inventory.holds.held.items() if id_ not in models
    }
    left_out = replace(inventory, holds=replace(inventory.holds, held=held)).exclude()
    steps = (
        ("rebuild", ["--full-refresh", "--select", *chosen], left_out),
        (
            "after-rebuild",
            ["--select", *(f"{each}+" for each in chosen)],
            [*left_out, *chosen],
        ),
    )
    for name, options, excluded in steps:
        step = Where(where.project, where.namespace, where.target / name)
        step.target.mkdir()
        exclude = ["--exclude", *excluded] if excluded else []
        eager = ["--indirect-selection", "eager", "--no-defer"]
        passed = False
        try:
            _ = run_output(env, "build", step, *options, *eager, *exclude)
            passed = True
        finally:
            did(Finished.read(step.target, passed=passed))
