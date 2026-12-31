"""Each model's last successful build, kept across failed and partial ones.

The kept build (``dbt_state``) answers "may this build do less?", so a failed
build forgets it. This file answers "when was this model last built, and what
had loaded by then?", so nothing forgets it: a build only replaces the entries
of the models it built (ADR 0122). A build takes out the entries of the models
it may change before dbt starts, and puts them back when it reports, so one
that is killed leaves them unknown and not wrong. It sits beside the kept build in
``ANALYTICS_DBT_STATE_PATH``, holds no SQL and no row of data, and only a
``dbt_build`` run, of which one runs at a time, writes it.
"""

import json
import os
import tempfile
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path

from analytics_transformations.dbt_state import state_folder
from analytics_transformations.manifest_values import mapping, read_json, text

LEDGER = "models.json"
FORMAT = 1


@dataclass(frozen=True)
class Data:
    """A source's data at its load mark, as read between two instants."""

    mark: str
    after: str
    by: str


@dataclass(frozen=True)
class Spread:
    """The newest and the oldest data of one source that a model holds. They
    differ when it reads the source by two paths, one through a waiting model."""

    newest: Data
    oldest: Data


@dataclass(frozen=True)
class Success:
    """A model's last successful build: when it ended, the instants between
    which that build read its inputs, the Dagster run, and the load mark it
    then saw of each source upstream of the model. ``behind`` has the sources
    it read through a model that was waiting (``input_data``). A source in
    neither has unknown loads."""

    built_at: str
    read_at: str
    read_by: str
    run: str
    marks: Mapping[str, str] = field(default_factory=dict[str, str])
    behind: Mapping[str, Spread] = field(default_factory=dict[str, Spread])

    def data(self, source: str) -> Spread | None:
        """What it holds of a source, or None when that is unknown."""
        if source not in self.marks:
            return self.behind.get(source)
        own = Data(self.marks[source], self.read_at, self.read_by)
        return Spread(own, own)


Ledger = Mapping[str, Success]


def _data(value: object) -> Data:
    entry = mapping(value)
    return Data(text(entry["mark"]), _instant(entry["after"]), _instant(entry["by"]))


def _spread(value: object) -> Spread:
    entry = mapping(value)
    return Spread(_data(entry["newest"]), _data(entry["oldest"]))


def _success(value: object) -> Success:
    entry = mapping(value)
    marks = {key: text(mark) for key, mark in mapping(entry["marks"]).items()}
    return Success(
        built_at=_instant(entry["built_at"]),
        read_at=_instant(entry["read_at"]),
        read_by=_instant(entry["read_by"]),
        run=str(entry["run"]),
        marks=marks,
        behind={key: _spread(each) for key, each in mapping(entry["behind"]).items()},
    )


def _instant(value: object) -> str:
    """A time with no offset can't be compared with one that has."""
    if datetime.fromisoformat(text(value)).tzinfo is None:
        raise ValueError(f"{value} has no offset")
    return text(value)


def read_ledger(env: Mapping[str, str], namespace: str) -> Ledger:
    """Every model's last success; empty when no folder keeps one, before the
    first build, or when the file can't be read as this version wrote it."""
    folder = state_folder(env, namespace)
    if folder is None:
        return {}
    try:
        kept = mapping(read_json(folder / LEDGER))
        if kept.get("format") != FORMAT:
            return {}
        return {key: _success(each) for key, each in mapping(kept["models"]).items()}
    except (OSError, KeyError, ValueError):
        return {}


def write_ledger(env: Mapping[str, str], namespace: str, ledger: Ledger) -> None:
    """Replace the file in one step, so a stopped run leaves a whole one."""
    folder = state_folder(env, namespace)
    if folder is None:
        return
    folder.mkdir(parents=True, exist_ok=True)
    models = {key: asdict(each) for key, each in ledger.items()}
    with tempfile.NamedTemporaryFile("w", dir=folder, delete=False) as file:
        _ = file.write(json.dumps({"format": FORMAT, "models": models}))
    os.replace(Path(file.name), folder / LEDGER)
