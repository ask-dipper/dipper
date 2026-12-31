"""Which data of each source a build put into a model (ADR 0122, ADR 0123).

A build reads the raw data of the moment, except through a model that waits for
its refresh rule: that one still holds what it read before. So a model can hold
new rows of a source by one path and old ones by another. ``newest`` says which
loads its next build is the first to include, and ``oldest`` how old it is.
"""

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field

from analytics_transformations.dbt_state import depends_on
from analytics_transformations.manifest_values import mapping
from analytics_transformations.model_ledger import Data, Ledger, Spread

# The data of each source. None is unknown: no mark, or no record of what a
# waiting model read.
Inputs = Mapping[str, Spread | None]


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


def _joined(one: Spread | None, other: Spread | None) -> Spread | None:
    if one is None or other is None:
        return None
    return Spread(
        max(one.newest, other.newest, key=lambda data: data.after),
        min(one.oldest, other.oldest, key=lambda data: data.after),
    )


@dataclass
class Reading:
    """What one build reads: the ``marks`` of the sources between ``after`` and
    ``by``, and, through a ``held`` model, what ``ledger`` says that one read."""

    manifest: object
    marks: Mapping[str, str]
    after: str
    by: str
    held: Collection[str]
    ledger: Ledger
    _found: dict[str, Inputs] = field(default_factory=dict[str, Inputs])

    def _of_parent(self, id_: str) -> Inputs:
        if id_.startswith("source."):
            mark = self.marks.get(id_)
            data = Data(mark, self.after, self.by) if mark else None
            return {id_: Spread(data, data) if data else None}
        if id_ not in self.held:
            return self.of(id_)
        last = self.ledger.get(id_)
        sources = upstream_sources(self.manifest, [id_])[id_]
        return {each: last.data(each) if last else None for each in sources}

    def of(self, id_: str) -> Inputs:
        """The data of every source that a build of this node includes now."""
        if id_ not in self._found:
            # A loop, which dbt doesn't allow, ends here.
            self._found[id_] = {}
            node = mapping(mapping(self.manifest)["nodes"]).get(id_)
            found: dict[str, Spread | None] = {}
            for parent in depends_on(node, "nodes") if node else []:
                for source, data in self._of_parent(parent).items():
                    seen = source in found
                    found[source] = _joined(found[source], data) if seen else data
            self._found[id_] = found
        return self._found[id_]
