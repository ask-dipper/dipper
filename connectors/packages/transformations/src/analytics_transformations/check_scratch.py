"""Which scratch builds of dbt checks are still needed (ADR 0127).

``dbt_check`` leaves its build in ``<environment>_check_<name>``. This module
pairs the schemas the warehouse has with the checks Dagster ran and says what
each build is: in use, kept on purpose, recent, or expired. It reads no
warehouse and drops nothing; ``defs/dbt_check_sweep.py`` does.
"""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal

# How long a finished check's tables stay, to read the rows that failed a test.
WINDOW = timedelta(hours=24)
# The suffixes generate_schema_name gives a namespace's schemas.
SUFFIXES = (
    "staging",
    "intermediate",
    "marts",
    "seeds",
    "snapshots",
    "test_failures",
)

State = Literal["active", "kept", "recent", "expired", "unmatched"]


@dataclass(frozen=True)
class EndedCheck:
    """A check that is over: when it ended, and whether it ran to a result. One
    canceled, or whose container died, has none worth reading."""

    run_id: str
    name: str
    status: str
    ended: datetime
    finished: bool

    @property
    def expires(self) -> datetime:
        return self.ended + WINDOW if self.finished else self.ended


@dataclass(frozen=True)
class Checks:
    """What Dagster knows of the checks, each by its scratch namespace."""

    active: frozenset[str] = frozenset()
    # Newest first.
    ended: Mapping[str, Sequence[EndedCheck]] = field(
        default_factory=dict[str, Sequence[EndedCheck]]
    )
    # Until when a person asked to keep a build.
    kept: Mapping[str, datetime] = field(default_factory=dict[str, datetime])


@dataclass(frozen=True)
class Scratch:
    """One check's scratch build and what may become of it."""

    namespace: str
    schemas: tuple[str, ...]
    state: State
    latest: EndedCheck | None = None
    expires: datetime | None = None


def namespaces(schemas: Iterable[str], environment: str) -> dict[str, tuple[str, ...]]:
    """The scratch namespaces of ``environment`` among ``schemas``, with the
    schemas of each."""
    found: dict[str, list[str]] = {}
    for schema in sorted(schemas):
        if not schema.startswith(f"{environment}_check_"):
            continue
        for suffix in SUFFIXES:
            namespace = schema.removesuffix(f"_{suffix}")
            if namespace != schema and namespace != f"{environment}_check":
                found.setdefault(namespace, []).append(schema)
                break
    return {namespace: tuple(each) for namespace, each in found.items()}


def judge(
    namespace: str, schemas: tuple[str, ...], checks: Checks, now: datetime
) -> Scratch:
    """What ``namespace`` is now. One no check of this Dagster built is
    ``unmatched``: someone else made it, so nobody here may drop it."""
    ended = checks.ended.get(namespace, ())
    latest = ended[0] if ended else None
    if namespace in checks.active:
        return Scratch(namespace, schemas, "active", latest)
    kept = checks.kept.get(namespace)
    if kept is not None and kept > now:
        return Scratch(namespace, schemas, "kept", latest, kept)
    if latest is None:
        return Scratch(namespace, schemas, "unmatched")
    # A check canceled before it built leaves the build of the one before it.
    expires = max(check.expires for check in ended)
    state: State = "recent" if expires > now else "expired"
    return Scratch(namespace, schemas, state, latest, expires)
