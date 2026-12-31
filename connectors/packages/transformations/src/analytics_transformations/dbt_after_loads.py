"""What a build after loads leaves in place (ADR 0079, ADR 0086, ADR 0093).

A view that needs no re-creating since the namespace's last successful build
(``dbt_state``) is left on a warehouse that binds a view when it is read. A
build the sensor starts leaves tables too: dlt records each finished load of
a raw dataset in the dataset's ``_dlt_loads``, and a successful build keeps
the last load it read for each dbt source. A table whose every upstream
source has the load it had then holds the rows a rebuild would write, unless
something no load mark shows can change them; such a table is built.
"""

import hashlib
import re
from collections.abc import Mapping
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Literal

from analytics_transformations import dbt_runs, dbt_state
from analytics_transformations.dbt_runs import EVERYTHING, Narrowing, Unloaded, Where
from analytics_transformations.dbt_state import (
    CHANGED,
    NODE_TYPES,
    TOOLKIT_PACKAGE,
    UNION_CONNECTIONS,
    KeptBuild,
    calling,
    changed_unit_tests,
    depends_on,
    descendants,
    failure_tables,
    moved,
    narrowable,
    reads_connections,
    same_macros,
    selector,
    tested,
    toolkit_hooks,
)
from analytics_transformations.manifest_values import mapping, read_json, text

# dbt's macros that query the warehouse while a model's SQL renders.
QUERIES = ("macro.dbt.run_query", "macro.dbt.statement")
# The models whose relation is a table that holds rows until it is rebuilt.
TABLES = ("table", "incremental")
# dbt's materializations, whose writes are known. What another one writes on
# each build is not.
KNOWN = ("view", "ephemeral", *TABLES)
# dbt parses without running an ``execute`` branch, so lists no macro called
# there. Built-in generic tests use adapter.dispatch to choose SQL, not to
# query the warehouse. Quoting names and asking the adapter type are pure too.
UNSEEN = re.compile(
    r"\b(execute|run_query|statement|adapter(?!\s*\.\s*(dispatch|quote|type)\s*\())\b"
)


# Why a build builds what it does (``build_evidence``): everything, for one of
# the first five reasons, or only what a changed input may have changed.
Scope = Literal[
    "manual",
    "commit",
    "history_refresh",
    "first_of_day",
    "nothing_to_compare",
    "changed_inputs",
]


@dataclass(frozen=True)
class Changes:
    """The nodes that may hold other data than after the kept build, by why.
    So may every node downstream of one, except for ``retest``: the models
    whose own unit tests changed."""

    # Sources with another load mark, and those with no mark to compare.
    loads: frozenset[str] = frozenset()
    unmarked: frozenset[str] = frozenset()
    # Nodes the project's own files changed, and those the warehouse lacks or
    # the kept build left out.
    project: frozenset[str] = frozenset()
    missing: frozenset[str] = frozenset()
    # Nodes whose data no mark or file can vouch for.
    varies: frozenset[str] = frozenset()
    retest: frozenset[str] = frozenset()
    # Models whose refresh rule is met, and those one leaves as they are.
    due: frozenset[str] = frozenset()
    held: frozenset[str] = frozenset()

    def affected(self, manifest: object) -> set[str]:
        why = (self.loads, self.unmarked, self.project, self.missing, self.varies)
        starts = self.due.union(*why)
        return (descendants(manifest, starts, self.held) | self.retest) - self.held


@dataclass(frozen=True)
class AfterLoads:
    """A build after loads: what it selects, and the views and tables it
    leaves in place unless they changed since the kept build. ``changes`` are
    what a build of changed inputs found."""

    narrowing: Narrowing
    views: tuple[str, ...] = ()
    tables: tuple[str, ...] = ()
    other: tuple[str, ...] = ()
    scope: Scope = "manual"
    changes: Changes | None = None
    # Models that wait for their refresh rule, whatever has loaded.
    held: tuple[str, ...] = ()

    @property
    def retained(self) -> tuple[str, ...]:
        return (*self.views, *self.tables, *self.other, *self.held)


def read_inputs(
    env: Mapping[str, str], where: Where, *, views: bool, files: str
) -> tuple[Unloaded, object]:
    """Read a fresh graph and the marks before dbt starts writing."""
    json_graph = dbt_runs.parse_build(env, where, verify=bool(files))
    day = dbt_state.today(env)
    skipped = replace(dbt_runs.unloaded(env, where, views=views), day=day)
    manifest = read_json(where.target / "manifest.json")
    dbt_runs.reject_skipped_dependents(manifest, skipped)
    if skipped.tracked:
        marks = seed_marks(manifest, where.project)
        skipped = replace(
            skipped,
            loads={**skipped.loads, **marks},
            files=files,
            json_graph=json_graph,
        )
    return skipped, manifest


def after_loads(
    manifest: object, kept: KeptBuild | None, skipped: Unloaded, *, by_sensor: bool
) -> AfterLoads:
    """A failed check-only baseline can never narrow a subsequent build."""
    if (
        kept is None
        or kept.failed_tests
        or not narrowable(manifest)
        or not same_macros(manifest, kept)
    ):
        scope: Scope = "nothing_to_compare" if by_sensor else "manual"
        return AfterLoads(EVERYTHING, scope=scope)
    if not by_sensor:
        return unchanged_views(manifest, kept, skipped)
    if kept.day == skipped.day:
        return unchanged(manifest, kept, skipped)
    if skipped.tracked and skipped.files and skipped.files == kept.files:
        plan = _daily(manifest, kept, skipped)
    else:
        plan = unchanged_views(manifest, kept, skipped)
    return replace(plan, scope="first_of_day")


def publication(
    manifest: object, kept: KeptBuild | None, skipped: Unloaded
) -> AfterLoads:
    """Use the same code and data selectors as a same-day automatic run.
    A publication cannot take the place of the first build of a new day."""
    if kept is not None and kept.day and kept.day == skipped.day:
        plan = after_loads(manifest, kept, skipped, by_sensor=True)
        if plan.narrowing.select:
            return plan
    raise RuntimeError(
        "Publication stopped before writing: no selective build is available "
        "for today. The commit is saved. Review the last build and run "
        "Build models explicitly to rebuild the project."
    )


def _daily(manifest: object, kept: KeptBuild, now: Unloaded) -> AfterLoads:
    """A new reporting day changes what a model may write, not a CSV.
    Only the static Snowflake path has compared every project file. Keep
    ordinary seeds together or refresh them all. Run even seed-only tests."""
    seeds = tuple(
        key
        for key, node in mapping(mapping(manifest)["nodes"]).items()
        if mapping(node)["resource_type"] == "seed"
    )
    if not seeds or kept.skipped or now.models or now.tables:
        return AfterLoads(EVERYTHING)
    if _affected(manifest, kept, now).intersection(seeds):
        return AfterLoads(EVERYTHING)
    kinds = ("model", *NODE_TYPES)
    select = (CHANGED, *(f"resource_type:{kind}" for kind in kinds if kind != "seed"))
    return AfterLoads(Narrowing(select=select, state=kept.folder), other=seeds)


def unchanged_views(
    manifest: object,
    kept: KeptBuild,
    skipped: Unloaded,
    affected: set[str] | None = None,
) -> AfterLoads:
    """Leave unchanged toolkit views in place. Only a same-day automatic build
    supplies ``affected``: it can also leave tables and unrelated tests out.
    dbt selects tests of rebuilt models eagerly and ``state:modified+`` adds
    project changes, including new and edited tests."""
    # dbt runs unit tests only with their model. Forcing an unchanged view
    # to build for its unit test would also select all its data tests.
    required = tested(manifest)
    if affected is not None:
        required &= affected
    views = _views(manifest, kept, skipped, required)
    tables = _left(manifest, skipped, affected) if affected is not None else []
    found = mapping(mapping(manifest)["nodes"])
    other: list[str] = []
    named = {"model"}
    if skipped.tracked and affected is not None:
        # Snowflake fixes SELECT * columns when it creates a view. Leave
        # it only with unchanged upstream data AND schema, never just data.
        views = sorted(set(skipped.views) - affected - set(skipped.models))
        other = sorted(
            id_
            for id_ in set(skipped.present_tables) - affected
            if id_ in found
            and mapping(found[id_])["resource_type"] in ("seed", "snapshot")
        )
        named.update(("seed", "snapshot"))
    left = {*views, *tables, *other}
    if not left:
        return AfterLoads(EVERYTHING)
    models = sorted(
        id_
        for id_, node in found.items()
        if mapping(node)["resource_type"] in named and id_ not in left
    )
    kinds = [
        kind
        for kind in NODE_TYPES
        if kind not in named and (affected is None or kind not in ("test", "unit_test"))
    ]
    tests: list[str] = []
    if affected is not None:
        # A kept view can show new rows. A test of several inputs must run
        # even if only one changed, and even if none was rebuilt.
        tests = sorted(
            id_
            for id_ in affected & found.keys()
            if mapping(found[id_])["resource_type"] == "test"
        )
    selectors = (
        CHANGED,
        *(f"resource_type:{kind}" for kind in kinds),
        *(
            selector(found[id_])
            for id_ in [*models, *tests]
            if id_ in required or _runnable(found[id_])
        ),
    )
    narrowing = Narrowing(select=selectors, state=kept.folder)
    return AfterLoads(narrowing, tuple(views), tuple(tables), tuple(other))


def _runnable(node: object) -> bool:
    # Disabled tests can remain in the manifest with no parents. Naming
    # each gives dbt a long, expensive list of selectors that match nothing.
    # Queue inline SQL only when its model must run a unit test (above).
    config = mapping(mapping(node).get("config") or {})
    return (
        config.get("enabled") is not False and config.get("materialized") != "ephemeral"
    )


def _views(
    manifest: object, kept: KeptBuild, skipped: Unloaded, required: set[str]
) -> list[str]:
    metadata = mapping(mapping(manifest)["metadata"])
    if metadata.get("adapter_type") != "duckdb":
        return []
    found = mapping(mapping(manifest)["nodes"])
    left = set(skipped.views) - set(skipped.models) - set(kept.skipped)
    left -= required | moved(manifest, kept)
    readers = calling(manifest, UNION_CONNECTIONS)
    return sorted(id_ for id_ in left if id_ in found and _is_view(found[id_], readers))


def _is_view(node: object, readers: set[str]) -> bool:
    """A toolkit view whose SQL depends on the project's files alone. A
    client's view may render its SQL from the warehouse, as with
    ``run_query``, so only the toolkit's, whose macros are known, qualify."""
    entry = mapping(node)
    config = mapping(entry["config"])
    view = entry["resource_type"] == "model" and config["materialized"] == "view"
    ours = entry.get("package_name") == TOOLKIT_PACKAGE
    return (
        view
        and ours
        and toolkit_hooks(config)
        and not reads_connections(entry, readers)
    )


def unchanged(manifest: object, kept: KeptBuild, skipped: Unloaded) -> AfterLoads:
    """As ``unchanged_views``, and leave too the tables in the warehouse that
    the kept build built and that read no raw dataset with a load since."""
    changes = _changes(manifest, kept, skipped)
    plan = unchanged_views(manifest, kept, skipped, changes.affected(manifest))
    return replace(plan, scope="changed_inputs", changes=changes)


def _affected(manifest: object, kept: KeptBuild, skipped: Unloaded) -> set[str]:
    """Nodes whose data may have changed even when dbt sees no code change."""
    return _changes(manifest, kept, skipped).affected(manifest)


def _changes(manifest: object, kept: KeptBuild, skipped: Unloaded) -> Changes:
    found = mapping(mapping(manifest)["nodes"])
    now, before = skipped.loads, kept.loads
    sources = mapping(mapping(manifest).get("sources") or {}).keys()
    marked = {id_ for id_ in sources if now.get(id_) and before.get(id_)}
    macros = mapping(mapping(manifest).get("macros") or {})
    dynamic = {
        id_
        for id_, macro in macros.items()
        if UNSEEN.search(str(mapping(macro).get("macro_sql") or ""))
    }
    readers = calling(manifest, UNION_CONNECTIONS, *QUERIES, *dynamic)
    project = moved(manifest, kept) | {
        id_
        for id_, table in failure_tables(manifest).items()
        if kept.failure_tables.get(id_) != table
    }
    return Changes(
        loads=frozenset(id_ for id_ in marked if now[id_] != before[id_]),
        unmarked=frozenset(sources - marked),
        project=frozenset(project | _changed_seeds(found, kept, skipped)),
        missing=frozenset({*kept.skipped, *_absent(found, skipped)}),
        varies=frozenset(_varying(found, readers, skipped)),
        # A changed unit test needs its own model but does not change its data.
        retest=frozenset(tested(manifest, changed_unit_tests(manifest, kept))),
        due=skipped.holds.due,
        held=frozenset(skipped.holds.held),
    )


def _changed_seeds(
    found: dict[str, object], kept: KeptBuild, skipped: Unloaded
) -> set[str]:
    """Seeds dbt compares by path alone, unless their file is as it was."""
    return {
        id_
        for id_, node in found.items()
        if _path_seed(node)
        and not (skipped.loads.get(id_) and skipped.loads[id_] == kept.loads.get(id_))
    }


def _absent(found: dict[str, object], skipped: Unloaded) -> set[str]:
    """Missing parents must refresh their descendants, where the inventory
    lists every kind of relation."""
    if not skipped.tracked:
        return set()
    present = {*skipped.views, *skipped.present_tables}
    return {id_ for id_, node in found.items() if id_ not in present and _stored(node)}


def _varying(
    found: dict[str, object], readers: set[str], skipped: Unloaded
) -> set[str]:
    """A model author can vouch for SQL rendered from declared inputs and
    hooks on the model itself. That promise never covers missing relations,
    unknown source marks, custom materializations, or a change to the
    project."""
    return {
        id_
        for id_, node in found.items()
        if not (skipped.tracked and _inputs_only(node))
        and (
            (skipped.tracked and mapping(node)["resource_type"] == "snapshot")
            or _varies(node, readers)
        )
    }


def _stored(node: object) -> bool:
    entry = mapping(node)
    config = mapping(entry.get("config") or {})
    return entry["resource_type"] in ("seed", "snapshot") or (
        entry["resource_type"] == "model" and config.get("materialized") != "ephemeral"
    )


def _inputs_only(node: object) -> bool:
    entry = mapping(node)
    config = mapping(entry.get("config") or {})
    meta = mapping(config.get("meta") or {})
    return (
        entry["resource_type"] in ("model", "snapshot")
        and config.get("materialized") in (*KNOWN, "snapshot")
        and meta.get("analytics_inputs_only") is True
    )


def _left(manifest: object, skipped: Unloaded, affected: set[str]) -> list[str]:
    """Keep only present, previously built tables with unchanged inputs and
    no new or changed unit test, which dbt runs only with its model."""
    found = mapping(mapping(manifest)["nodes"])
    left = set(skipped.present_tables) - set(skipped.models) - affected
    return sorted(
        id_
        for id_ in left
        if id_ in found and mapping(found[id_])["resource_type"] == "model"
        if mapping(mapping(found[id_])["config"])["materialized"] in TABLES
    )


def _varies(node: object, readers: set[str]) -> bool:
    """Whether a node's rows can change with no new load and no change to
    the project: a hook of a client's runs with the model, seed or snapshot,
    or the model's materialization is not dbt's, or its SQL lists a source's
    connections or may query the warehouse as it renders."""
    entry = mapping(node)
    config = mapping(entry.get("config") or {})
    kind = entry["resource_type"]
    if kind in ("seed", "snapshot"):
        return config.get("materialized", kind) != kind or not toolkit_hooks(config)
    if entry["resource_type"] == "test":
        if not depends_on(entry, "nodes"):
            return True
    elif entry["resource_type"] != "model":
        return False
    unknown = entry["resource_type"] == "model" and (
        not toolkit_hooks(config) or config.get("materialized") not in KNOWN
    )
    queries = UNSEEN.search(str(entry.get("raw_code") or "")) is not None
    return unknown or queries or bool(readers & set(depends_on(entry, "macros")))


def seed_marks(manifest: object, project: Path) -> dict[str, str]:
    """dbt compares a seed over 1 MiB by path. Read the actual client CSV
    before building; seeds outside the project remain untracked."""
    marks: dict[str, str] = {}
    root = project.resolve()
    for id_, node in mapping(mapping(manifest)["nodes"]).items():
        if not _path_seed(node):
            continue
        entry = mapping(node)
        if (
            not entry.get("root_path")
            or Path(text(entry["root_path"])).resolve() != root
        ):
            continue
        path = (root / text(entry["original_file_path"])).resolve()
        if path.is_relative_to(root) and path.suffix == ".csv" and path.is_file():
            with path.open("rb") as data:
                marks[id_] = hashlib.file_digest(data, "sha256").hexdigest()
    return marks


def _path_seed(node: object) -> bool:
    entry = mapping(node)
    checksum = mapping(entry.get("checksum") or {})
    return entry["resource_type"] == "seed" and checksum.get("name") == "path"
