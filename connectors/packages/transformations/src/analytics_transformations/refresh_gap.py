"""How long new rows have waited to get into an incremental model (ADR 0123).

An incremental model reads again only so many days. Rows older than that when
they reach it are left out, and dbt reports no error. They can be late because
the model itself waited, or because a model upstream did: a build that at last
updates that one hands over everything that came since it was left alone, even
to a model that has been built every day.

So each model remembers which waiting models it read through, and when each of
those had last read. Once one has moved on, that older instant is where the
model's own gap begins.
"""

from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from analytics_transformations.dbt_state import depends_on, manifest_nodes
from analytics_transformations.refresh_progress import UNKNOWN, Progress, Progresses

# The longest a build may take. SQL that counts days back from now does so when
# its model runs, which can be this long after the build began.
LONGEST_BUILD = timedelta(hours=4)


@dataclass
class Through:
    """The waiting models a build reads through. ``held`` may grow as long as
    each model is asked for only after everything upstream is decided."""

    manifest: object
    held: Collection[str]
    progress: Progresses
    _found: dict[str, Mapping[str, datetime]] = field(
        default_factory=dict[str, Mapping[str, datetime]]
    )

    def _parent(self, id_: str) -> Mapping[str, datetime]:
        if id_ not in self.held:
            return self.of(id_)
        last = self.progress.get(id_)
        return {id_: last.read_at, **last.through} if last else {id_: UNKNOWN}

    def of(self, id_: str) -> Mapping[str, datetime]:
        """Each waiting model that this node would hold data of, and from when
        that data is."""
        if id_ not in self._found:
            # A loop, which dbt doesn't allow, ends here.
            self._found[id_] = {}
            node = manifest_nodes(self.manifest).get(id_)
            found: dict[str, datetime] = {}
            for parent in depends_on(node, "nodes") if node else []:
                for each, at in self._parent(parent).items():
                    found[each] = min(at, found.get(each, at))
            self._found[id_] = found
        return self._found[id_]


def unread_since(last: Progress, now: Mapping[str, datetime]) -> datetime:
    """From when on a build may bring the model rows that it hasn't read.
    ``now`` are the waiting models that build reads through: one that is as it
    was brings nothing new."""
    moved = [at for id_, at in last.through.items() if now.get(id_) != at]
    return min([last.read_at, *moved])


def caught_up(last: Progress, now: Mapping[str, datetime]) -> bool:
    """Whether a stopped model that it was built from has moved on since."""
    return any(now.get(id_) != last.through.get(id_) for id_ in last.stopped)


def ancestors_first(manifest: object, ids: Collection[str]) -> list[str]:
    """``ids``, each after every one of them that it reads."""
    nodes = manifest_nodes(manifest)
    seen: set[str] = set()
    found: list[str] = []

    def visit(id_: str) -> None:
        if id_ in seen:
            return
        seen.add(id_)
        for parent in sorted(depends_on(nodes[id_], "nodes")) if id_ in nodes else ():
            visit(parent)
        if id_ in ids:
            found.append(id_)

    for id_ in sorted(ids):
        visit(id_)
    return found
