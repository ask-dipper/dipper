"""The order in which a build rebuilds models whole (ADR 0123).

A model to rebuild must first find its inputs up to date, and nothing may read
it before it is rebuilt. Otherwise what reads it would be built from old rows,
or fail on a column it doesn't have yet, and pass for up to date. So the main
build leaves out these models with everything downstream of them. Then come the
models that no other one still stands before, and then what reads only finished
ones, until none is left. A test runs once all it reads is built.
"""

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass

from analytics_transformations.dbt_runs import NodeResult
from analytics_transformations.dbt_state import (
    RELATION_TYPES,
    depends_on,
    descendants,
    manifest_nodes,
    model_selector,
)
from analytics_transformations.manifest_values import mapping

# dbt's words for a test that says nothing good of the models it reads.
NOT_PASSED = ("fail", "error", "skipped")


def selectable(manifest: object, ids: Iterable[str]) -> dict[str, str]:
    """The selector of each node that a build names. Its tests follow it."""
    nodes = manifest_nodes(manifest)
    return {
        id_: model_selector(nodes[id_])
        for id_ in sorted(ids)
        if id_ in nodes and not id_.startswith("test.")
    }


def after_main(
    manifest: object, rebuild: Collection[str], held: Collection[str]
) -> set[str]:
    """What the main build leaves to the steps: ``rebuild``, and every node
    downstream that no waiting model keeps from being built."""
    nodes = manifest_nodes(manifest)
    return {
        id_
        for id_ in descendants(manifest, rebuild, held)
        if id_ in nodes
        and id_.split(".")[0] in (*RELATION_TYPES, "test")
        and not (id_.startswith("test.") and _reads(nodes[id_]) & set(held))
    }


def _reads(node: object) -> set[str]:
    return set(depends_on(node, "nodes"))


@dataclass(frozen=True)
class Step:
    """One dbt command: ``build`` these nodes, ``whole`` or as they usually
    are, and leave out what is ``still`` to come."""

    build: Sequence[str]
    whole: bool
    still: Sequence[str]


def steps(
    manifest: object, rebuild: Collection[str], held: Collection[str]
) -> list[Step]:
    pending = set(rebuild)
    left = set(selectable(manifest, after_main(manifest, rebuild, held)))
    found: list[Step] = []

    def add(ids: set[str], *, whole: bool) -> None:
        left.difference_update(ids)
        if ids:
            found.append(Step(sorted(ids), whole, sorted(left)))

    while pending:
        ready = {
            id_
            for id_ in pending
            if not any(
                id_ in descendants(manifest, [other], held) for other in pending - {id_}
            )
        }
        # A loop, which dbt doesn't allow, ends here.
        ready = ready or set(pending)
        pending -= ready
        add(ready, whole=True)
        add(left - descendants(manifest, pending, held), whole=False)
    return found


def unproven(manifest: object, reported: Iterable[NodeResult]) -> set[str]:
    """The nodes that a test dbt was asked to run reads, and that didn't pass."""
    nodes = manifest_nodes(manifest)
    return {
        parent
        for result in reported
        if result.node.startswith("test.") and result.status in NOT_PASSED
        for parent in _reads(nodes.get(result.node, {}))
    }


def unreached(
    manifest: object, ids: Iterable[str], reported: Iterable[NodeResult]
) -> list[NodeResult]:
    """An outcome for each node of ``ids`` that dbt hasn't come to. It is never
    asked for an ephemeral model, which has none."""
    nodes = manifest_nodes(manifest)
    seen = {result.node for result in reported}
    return [
        NodeResult(id_, "skipped", None, None)
        for id_ in sorted(set(ids) - seen)
        if mapping(mapping(nodes[id_]).get("config") or {}).get("materialized")
        != "ephemeral"
    ]
