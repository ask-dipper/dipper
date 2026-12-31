"""Say which imports a code location's memory is.

    python - MODULE...    import the modules, load their Dagster definitions,
                          and print each package's own share as JSON

A module's share is what the process grew by while it ran, less the modules
it imported. The first package to import a shared dependency pays for it."""

import ctypes
import gc
import importlib
import json
import sys
import time
from collections import defaultdict
from importlib.machinery import ExtensionFileLoader, SourceFileLoader


def memory() -> tuple[int, int]:
    """This process's anonymous and file-backed resident memory, in KiB."""
    found = {}
    with open("/proc/self/status") as status:
        for line in status:
            name, _, value = line.partition(":")
            if name in ("RssAnon", "RssFile"):
                found[name] = int(value.split()[0])
    return found["RssAnon"], found["RssFile"]


own: dict[str, list[int]] = defaultdict(lambda: [0, 0])
stack: list[list[int]] = []


def package(name: str) -> str:
    parts = name.split(".")
    deep = parts[0] in ("google", "analytics_ingestion", "analytics_transformations")
    return ".".join(parts[: 2 if deep else 1])


def watch(loader: type, method: str) -> None:
    original = getattr(loader, method)

    def wrapped(self, given):
        # A spec has a name; a module may define one of its own.
        name = getattr(given, "__name__", None) or given.name
        before = memory()
        stack.append([0, 0])
        try:
            return original(self, given)
        finally:
            after = memory()
            grown = [after[0] - before[0], after[1] - before[1]]
            nested = stack.pop()
            for i in (0, 1):
                own[package(name)][i] += grown[i] - nested[i]
                if stack:
                    stack[-1][i] += grown[i]

    setattr(loader, method, wrapped)


def main() -> None:
    stages = {"python": memory()}
    watch(SourceFileLoader, "exec_module")
    watch(ExtensionFileLoader, "create_module")
    watch(ExtensionFileLoader, "exec_module")
    began = time.monotonic()
    for name in sys.argv[1:]:
        module = importlib.import_module(name)
        stages[f"import {name}"] = memory()
        found = getattr(module, "defs", None)
        load = getattr(found, "load_defs", None)
        if load is not None:
            loaded = load()
            stages["definitions"] = memory()
            loaded.get_repository_def().load_all_definitions()
            stages["repository"] = memory()
    gc.collect()
    stages["collected"] = memory()
    ctypes.CDLL("libc.so.6").malloc_trim(0)
    stages["trimmed"] = memory()
    top = sorted(own.items(), key=lambda item: -sum(item[1]))[:40]
    print(
        json.dumps(
            {
                "arguments": sys.argv[1:],
                "seconds": round(time.monotonic() - began, 1),
                "modules": len(sys.modules),
                "stages_kib": stages,
                "own_kib": dict(top),
            }
        )
    )


main()
