"""NOT FOR MERGE. Times what the dbt tests do: nested spans, one JSON a line."""

import functools
import json
import os
import sys
import time
from pathlib import Path

T0 = time.time()
ROWS = []
TEST = ["collect"]
WORKER = os.environ.get("PYTEST_XDIST_WORKER", "main")
OUT = Path("/tmp/measure")


def emit(kind, start, **extra):
    ROWS.append({"k": kind, "s": round(start, 3), "e": round(time.time(), 3), "t": TEST[0], "w": WORKER, **extra})


def span(kind, function, describe=lambda *a, **k: {}):
    @functools.wraps(function)
    def timed(*args, **kwargs):
        start = time.time()
        try:
            return function(*args, **kwargs)
        finally:
            try:
                extra = describe(*args, **kwargs)
            except Exception as error:
                extra = {"bad": repr(error)}
            emit(kind, start, **extra)

    return timed


def wrap(module, name, kind=None, describe=lambda *a, **k: {}):
    setattr(module, name, span(kind or name, getattr(module, name), describe))


def _perf(args, start):
    parts = [str(a) for a in args]
    if "--target-path" not in parts:
        return {}
    perf = Path(parts[parts.index("--target-path") + 1]) / "perf_info.json"
    if not perf.is_file() or perf.stat().st_mtime < start:
        return {}
    info = json.loads(perf.read_text())
    return {"load": round(info.get("load_all_elapsed") or 0, 3), "partial": bool(info.get("is_partial_parse_enabled"))}


def _name(args):
    parts = [str(a) for a in args]
    if "-m" in parts:
        return parts[parts.index("-m") + 1].rsplit(".", 1)[-1]
    return " ".join([Path(parts[0]).name, *parts[1:2]])


def process(kind, function):
    @functools.wraps(function)
    def timed(*args, **kwargs):
        command = args[0] if args else kwargs.get("args")
        start = time.time()
        try:
            return function(*args, **kwargs)
        finally:
            emit(kind, start, cmd=_name(command), **_perf(command, start))

    return timed


# Before conftest.py keeps the real method.
from dbt.parser.manifest import ManifestLoader

_real = ManifestLoader.__dict__["get_full_manifest"].__func__


def _parse(cls, config, **options):
    start = time.time()
    saved = Path(config.project_target_path) / "partial_parse.msgpack"
    partial = saved.is_file() and bool(getattr(config.args, "PARTIAL_PARSE", True))
    try:
        return _real(cls, config, **options)
    finally:
        emit("parse", start, partial=partial, project=config.project_name)


ManifestLoader.get_full_manifest = classmethod(_parse)


def pytest_addoption(parser):
    parser.addoption("--measure-order", default="")


def pytest_collection_modifyitems(config, items):
    order = config.getoption("--measure-order")
    if order == "reverse":
        items.reverse()
    elif order:
        # Files keep together, so each keeps its worker; the seed orders both.
        import random

        files = {}
        for item in items:
            files.setdefault(item.path, []).append(item)
        groups = list(files.values())
        rng = random.Random(order)
        rng.shuffle(groups)
        for group in groups:
            rng.shuffle(group)
        items[:] = [item for group in groups for item in group]


def pytest_sessionstart(session):
    for found in session.config.pluginmanager.get_plugins():
        if hasattr(found, "_full_manifest"):
            conftest = found
            break
    else:
        return
    wrap(conftest, "_invoke", "dbt", lambda c, o: {"cmd": _name(c)})
    wrap(conftest, "_manifest_key" if hasattr(conftest, "_manifest_key") else "manifest_key", "key")
    wrap(conftest, "_full_manifest", "manifest", lambda *a, **k: {"hit": conftest._reused is not None})
    conftest._REAL_RUN = process("process", conftest._REAL_RUN)
    conftest._REAL_TEE = process("process", conftest._REAL_TEE)
    # As the tests import them: by this name, before any test module.
    import tests.client_repository as repository
    import tests.dbt_selection as selection
    import tests.shopify_order_fixtures as orders
    from analytics_transformations.defs import dbt_build, dbt_check

    wrap(repository, "toolkit_repository", "setup")
    wrap(repository, "commit_file", "setup")
    wrap(orders, "write_raw", "setup")
    wrap(selection, "_parse", "selection")
    wrap(selection, "_ls", "selection")
    wrap(dbt_build, "build")
    wrap(dbt_check, "run_check", "check")
    import tests.dbt_check_builds as checks
    import tests.dbt_state_builds as states

    for module, names in ((checks, ("sample", "failed_test")), (states, ("with_tables",))):
        for name in names:
            if hasattr(module, name):
                wrap(module, name, "start", lambda *a, _n=name, **k: {"cmd": _n})


def pytest_runtest_logstart(nodeid, location):
    TEST[0] = nodeid


def pytest_runtest_logreport(report):
    if WORKER != "main":
        ROWS.append({"k": report.when, "s": round(report.start, 3), "e": round(report.stop, 3), "t": report.nodeid, "w": WORKER, "o": report.outcome})


def pytest_sessionfinish(session):
    if WORKER == "main":
        return
    emit("session", T0)
    OUT.mkdir(exist_ok=True)
    (OUT / f"{WORKER}.jsonl").write_text("".join(json.dumps(row) + "\n" for row in ROWS))
