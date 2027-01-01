"""Run only in a throwaway network and Postgres, without credentials."""

import sys
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Self

sys.path.insert(0, "/worker")
import jobs as j
import service as s
from dbos import DBOS

assert j.VERSION == "test" and j.PG["password"] == "fixture"
j.validate = lambda: None
j.wh.first_incomplete = lambda _first, today, _zone: today
j.wh.advance = lambda *_a: None
j.wh.cleanup = lambda _name: None


class State:
    def __init__(self) -> None:
        self.states = {}

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_args: object) -> None:
        pass

    def claim(self, token: str) -> str:
        return self.states.setdefault(token, "claimed")

    def revoke(self, token: str) -> str:
        if self.states.get(token) != "published":
            self.states[token] = "revoked"
        return self.states[token]


d = State()
j.wh.session = lambda: d
j.wh.gate = lambda _q: d
trigger = threading.Event()
read = threading.Event()


def stage(*_args: object) -> dict[str, int]:
    read.set()
    assert trigger.wait(55)
    return {"contacts": 15, "clicks": 1}


def put(token: str, *_args: object) -> str:
    if d.claim(token) == "revoked":
        return "revoked"
    d.states[token] = "published"
    return "published"


j.wh.extract = stage
j.wh.publish = put
builds = []


def build(
    token: str, reserve: Callable[[], bool], report: Callable[[str], None]
) -> str:
    assert reserve()
    builds.append(token)
    report("fake-build")
    return "fake-build"


j.build.run = build
j.boot()
try:
    s.GATE = s.Path("/tmp/active")
    s.GATE.touch()
    assert not s.latest()["on"]
    a = s.dispatch({"op": "start"})["id"]
    assert read.wait(30)
    b = s.dispatch({"op": "start"})["id"]
    assert s.dispatch({"op": "cancel", "id": b})["canceled"]
    assert s.dispatch({"op": "cancel", "id": a})["canceled"]
    trigger.set()
    c = s.dispatch({"op": "start"})["id"]

    def wait(key: str) -> str:
        for _ in range(160):
            j.settle()
            r = s.dispatch({"op": "get", "id": key})
            if r["status"] not in ("running", "queued"):
                return r["status"]
            time.sleep(0.25)
        raise TimeoutError

    assert wait(a) == wait(b) == "canceled"
    assert wait(c) == "succeeded"
    assert len(builds) == 1
    assert s.dispatch({"op": "switch", "on": True})["on"]
    with j.db() as db:
        db.execute("update roster_worker.settings set due=now()-interval '1 day'")
    j.tick()
    j.tick()
    assert len(s.rows()) == 4
    assert wait(s.latest()["last"]["id"]) == "succeeded"
    assert not s.dispatch({"op": "switch", "on": False})["on"]
    j.wh.days = lambda: [{}] * 4
    t = datetime.now(j.ZONE).date()
    h = s.dispatch(
        {
            "op": "backfill",
            "from": str(t - timedelta(days=4)),
            "to": str(t),
            "reload": True,
        }
    )
    assert h["runs"] == 2
    for r in s.rows("batch is not null"):
        assert wait(j.PREFIX + r["token"]) == "succeeded"
    assert len(builds) == 3
    print(  # noqa: T201 - test summary
        "passed",
        len(s.rows()),
        "runs",
        len(builds),
        "builds",
        s.history(h["historyLoad"]["id"])["loaded"],
        "history days",
    )
finally:
    trigger.set()
    DBOS.destroy()
