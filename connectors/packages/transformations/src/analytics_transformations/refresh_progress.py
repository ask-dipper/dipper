"""What each stored model last read, for the refresh rules (ADR 0123).

A rule asks two things of a model's past: when did its last successful build
begin to read, and is the model still defined as it was then? One small file
beside the kept build answers both. Unlike the kept build and the model ledger
(ADR 0122) nothing is taken out of it before a build: a build that fails or is
killed leaves the older instant, so the model stays due and is built again.

A build that holds a model back says so here first. A rule can be removed while
its model waits, and the next build must still know that the model has not read
what the others have. The file holds no SQL and no row of data. Only a
``dbt_build`` run, of which one runs at a time, writes it.
"""

import hashlib
import json
import os
import tempfile
from collections.abc import Iterable, Mapping
from dataclasses import asdict, dataclass, replace
from datetime import datetime
from pathlib import Path

from analytics_transformations.dbt_state import depends_on, state_folder
from analytics_transformations.manifest_values import mapping, read_json, text
from analytics_transformations.model_ledger import Ledger

FILE = "refresh.json"
FORMAT = 1
# What of a node decides the rows it writes. The parse also notes when and
# where it ran and what people wrote about the node, which change nothing.
DEFINES = (
    "alias",
    "checksum",
    "columns",
    "config",
    "contract",
    "database",
    "identifier",
    "language",
    "materialized",
    "raw_code",
    "relation_name",
    "schema",
    "source_name",
    "tags",
    "version",
)


@dataclass(frozen=True)
class Progress:
    """A model's last successful build: the instant from which it read, and
    its definition then. ``held`` is whether a build has left it waiting since,
    and ``reread_days`` how far back its own SQL read when it was held."""

    read_at: datetime
    definition: str
    held: bool = False
    reread_days: int | None = None


Progresses = Mapping[str, Progress]


def _progress(value: object) -> Progress:
    entry = mapping(value)
    read_at = datetime.fromisoformat(text(entry["read_at"]))
    if read_at.tzinfo is None:
        raise ValueError(f"{entry['read_at']} has no offset")
    days = entry.get("reread_days")
    return Progress(
        read_at,
        # Empty when only the model ledger knew of the build (``known``).
        str(entry["definition"]),
        entry.get("held") is True,
        days if isinstance(days, int) else None,
    )


def read_progress(env: Mapping[str, str], namespace: str) -> Progresses:
    """Every model's progress; empty when no folder keeps one, before the first
    build, or when the file can't be read as this version wrote it."""
    folder = state_folder(env, namespace)
    if folder is None:
        return {}
    try:
        kept = mapping(read_json(folder / FILE))
        if kept.get("format") != FORMAT:
            return {}
        return {key: _progress(each) for key, each in mapping(kept["models"]).items()}
    except (OSError, KeyError, ValueError):
        return {}


def write_progress(env: Mapping[str, str], namespace: str, found: Progresses) -> None:
    """Replace the file in one step, so a stopped run leaves a whole one."""
    folder = state_folder(env, namespace)
    if folder is None:
        return
    folder.mkdir(parents=True, exist_ok=True)
    models = {
        key: {**asdict(each), "read_at": each.read_at.isoformat()}
        for key, each in found.items()
    }
    with tempfile.NamedTemporaryFile("w", dir=folder, delete=False) as file:
        _ = file.write(json.dumps({"format": FORMAT, "models": models}))
    os.replace(Path(file.name), folder / FILE)


def known(progress: Progresses, ledger: Ledger) -> Progresses:
    """``progress`` with what the model ledger alone knows: builds from before
    this file, or by a toolkit without it. How a model was defined then is
    unknown, which no definition equals."""
    found = dict(progress)
    for id_, success in ledger.items():
        read_at = datetime.fromisoformat(success.read_at)
        if id_ not in found or found[id_].read_at < read_at:
            found[id_] = Progress(read_at, "")
    return found


def holding(
    progress: Progresses, held: Iterable[str], reread: Mapping[str, int | None]
) -> Progresses:
    """Note, before dbt starts, that this build leaves ``held`` as they are."""
    found = dict(progress)
    for id_ in held:
        if id_ in found:
            last = found[id_]
            days = reread.get(id_) or last.reread_days
            found[id_] = replace(last, held=True, reread_days=days)
    return found


def _digest(*parts: object) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True).encode()).hexdigest()


def definitions(
    manifest: object, settings: Mapping[str, str], loads: Mapping[str, str]
) -> dict[str, str]:
    """A digest for each node of all that can change its rows besides new raw
    data: itself, everything upstream of it, every macro, and what renders the
    project. It may differ when no row would, never the other way round.
    ``loads`` has the marks of seeds dbt compares by path alone."""
    root = mapping(manifest)
    nodes = {**mapping(root["nodes"]), **mapping(root.get("sources") or {})}
    macros = {
        id_: mapping(macro).get("macro_sql")
        for id_, macro in mapping(root.get("macros") or {}).items()
    }
    project = _digest(macros, dict(settings))
    found: dict[str, str] = {}

    def define(id_: str) -> str:
        if id_ not in found:
            # A loop, which dbt doesn't allow, ends here.
            found[id_] = id_
            node = mapping(nodes.get(id_) or {})
            own = {key: node.get(key) for key in DEFINES}
            seed = loads.get(id_) if id_.startswith("seed.") else None
            parents = sorted(map(define, depends_on(node, "nodes")))
            found[id_] = _digest(project, own, seed, parents)
        return found[id_]

    return {id_: define(id_) for id_ in nodes}
