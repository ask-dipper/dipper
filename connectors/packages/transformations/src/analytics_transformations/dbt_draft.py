"""What a check of a draft builds, given the last build ``dbt_state`` kept.

A check builds the nodes the draft changes, what depends on them, and the
toolkit staging the kept build left out, and reads everything else from the
namespace that build wrote (ADR 0079).
"""

import json
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import cast

from analytics_transformations.dbt_after_loads import seed_marks
from analytics_transformations.dbt_runs import (
    Narrowing,
    Unloaded,
    Where,
    run_output,
)
from analytics_transformations.dbt_state import (
    CHANGED,
    MANIFEST,
    UNION_CONNECTIONS,
    KeptBuild,
    calling,
    depends_on,
    descendants,
    manifest_nodes,
    moved,
    reads_connections,
    selector,
    tested,
)
from analytics_transformations.manifest_values import mapping, read_json, sequence, text

CHECKED_TYPES = ("model", "seed", "snapshot", "test", "unit_test", "function")


def _listed(output: str) -> list[str]:
    """The node IDs ``dbt ls --output json`` printed, one object a line."""
    lines = [line for line in output.splitlines() if line.startswith("{")]
    return [text(mapping(_json(line))["unique_id"]) for line in lines]


def _json(line: str) -> object:
    return cast(object, json.loads(line))


def changed(
    env: Mapping[str, str], where: Where, kept: KeptBuild, skipped: Unloaded
) -> list[str]:
    """Parse the project and list the nodes a check builds that changed since
    ``kept`` or depend on one that did, but for those ``skipped`` leaves out."""
    options = ["--quiet", "--log-format", "text", "--select", CHANGED]
    options += ["--indirect-selection", "eager"]
    options += ["--state", str(kept.folder)]
    excluded = skipped.exclude()
    options += ["--exclude", *excluded] if excluded else []
    listed = ["--resource-type", *CHECKED_TYPES, "--output", "json"]
    keys = ["--output-keys", "unique_id"]
    return _listed(run_output(env, "ls", where, *options, *listed, *keys))


def seeds_compared(manifest: object, project: Path, kept: KeptBuild) -> bool:
    """For seeds dbt compares by path, require the production content digest."""
    marks = seed_marks(manifest, project)
    return all(
        key in marks and marks[key] == kept.loads.get(key)
        for key, node in manifest_nodes(manifest).items()
        if mapping(node)["resource_type"] == "seed"
        and mapping(mapping(node)["checksum"])["name"] == "path"
    )


def _above(manifest: object, ids: Iterable[str]) -> set[str]:
    """``ids`` and every node one of them reads, directly or through others."""
    parents = mapping(mapping(manifest).get("parent_map") or {})
    queue, seen = list(ids), set[str]()
    while queue:
        id_ = queue.pop()
        if id_ not in seen:
            seen.add(id_)
            queue += map(text, sequence(parents.get(id_) or []))
    return seen


def reads_failed(manifest: object, kept: KeptBuild, modified: Iterable[str]) -> bool:
    """Whether a node in ``modified``, or one it reads, directly or through
    others, is read by a data test that ``kept`` failed."""
    nodes = manifest_nodes(manifest)
    tested_nodes = {
        id_
        for test in kept.failed_tests
        for id_ in depends_on(nodes.get(test, {}), "nodes")
    }
    return bool(tested_nodes & _above(manifest, modified))


def _between(manifest: object, modified: Iterable[str]) -> set[str]:
    """The nodes from a node that reads every connection of a source to one
    in ``modified``. A deferred relation on that path may predate a
    connection's first load."""
    nodes = manifest_nodes(manifest)
    parents = mapping(mapping(manifest).get("parent_map") or {})
    readers = calling(manifest, UNION_CONNECTIONS)
    reaches: dict[str, bool] = {}

    def reads(id_: str) -> bool:
        if id_ not in reaches:
            reaches[id_] = False
            read = map(text, sequence(parents.get(id_) or []))
            node = nodes.get(id_)
            here = node is not None and reads_connections(node, readers)
            reaches[id_] = here or any(reads(parent) for parent in read)
        return reaches[id_]

    above = _above(manifest, modified)
    return {id_ for id_ in above - set(modified) if id_ in nodes and reads(id_)}


def _said(manifest: object) -> dict[str, tuple[object, ...]]:
    """What the YAML says of each model, seed and snapshot: its description,
    its meta and its columns."""
    return {
        id_: (
            mapping(node).get("description"),
            mapping(mapping(node).get("config") or {}).get("meta"),
            mapping(node).get("columns"),
        )
        for id_, node in manifest_nodes(manifest).items()
        if mapping(node)["resource_type"] in ("model", "seed", "snapshot")
    }


def redescribed(manifest: object, kept: KeptBuild, skipped: Unloaded) -> set[str]:
    """The nodes whose YAML says something else than in ``kept``. dbt's
    ``state:modified`` leaves them out, as their rows stay the same, but a
    draft that changes only a description or a personal-data mark still needs
    a check to be published."""
    before = _said(read_json(kept.folder / MANIFEST))
    now = _said(manifest)
    changed = {id_ for id_, said in now.items() if before.get(id_, said) != said}
    return changed - set(skipped.models)


def draft_changes(
    manifest: object,
    kept: KeptBuild,
    skipped: Unloaded,
    modified: Iterable[str],
    described: Iterable[str] = (),
) -> Narrowing:
    """Build what a draft changes, what depends on it, the models whose
    ``modified`` unit tests changed, each node from one that reads every
    connection of a source to a modified one, the toolkit staging the kept
    build left out that has loaded since, each node that reads another node
    than in the kept build and what depends on it, the ``described`` nodes
    alone, and every function, which
    a check writes where the next one reads it; read the rest from the kept
    build's namespace."""
    nodes = manifest_nodes(manifest)
    other = sorted(moved(manifest, kept))
    built = {*modified, *descendants(manifest, other)}
    loaded = set(kept.skipped) - set(skipped.models)
    loaded |= tested(manifest, modified) | _between(manifest, built)
    loaded |= set(described)
    restored = sorted(id_ for id_ in loaded if id_ in nodes)
    selectors = (
        CHANGED,
        "resource_type:function",
        *(selector(nodes[id_]) for id_ in restored),
        *(selector(nodes[id_]) + "+" for id_ in other),
    )
    return Narrowing(select=selectors, state=kept.folder, defer=True)
