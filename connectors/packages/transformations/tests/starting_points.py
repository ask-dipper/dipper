"""Projects that are slow to prepare, prepared once per test process.

A build that several tests start from is made once, and each test gets a copy
of everything it wrote: the client repository with its history, the warehouse
file, the kept state and client.yaml. A kept build records where its warehouse
is and is refused anywhere else, so every copy goes to the same folder, which
is emptied first, rather than to the test's own.
"""

import shutil
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

Env = dict[str, str]
Prepare = Callable[["StartingPoints", Path], Env]


class StartingPoints:
    def __init__(self, folder: Path) -> None:
        self._work: Path = folder / "work"
        self._saved: Path = folder / "saved"
        self._envs: dict[str, Env] = {}

    def copy(self, prepare: Prepare) -> tuple[Path, Env]:
        """A fresh copy of what ``prepare`` wrote to the folder it was given,
        and its environment. ``prepare`` may itself start from a copy."""
        # A kept build is of one day (ADR 0086), so none outlives midnight.
        today = datetime.now().astimezone().date()
        name = f"{prepare.__name__}-{today}"
        if name not in self._envs:
            self._empty()
            self._work.mkdir(parents=True)
            env = prepare(self, self._work)
            _ = shutil.copytree(self._work, self._saved / name, symlinks=True)
            self._envs[name] = env
        self._empty()
        _ = shutil.copytree(self._saved / name, self._work, symlinks=True)
        return self._work, dict(self._envs[name])

    def _empty(self) -> None:
        if self._work.exists():
            shutil.rmtree(self._work)
