"""Run only in a throwaway network and Postgres, without credentials."""

import sys
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Self

sys.path.insert(0, "/worker")
import jobs as j
import service as s
from analytics_ingestion.kit.http import retrying_session
from dbos import DBOS


def write_client(schedule: str) -> None:
    Path("/tmp/client.yaml").write_text(
        "version: 1\nclient: fixture\nwarehouse: snowflake\n"
        "reporting_time_zone: America/Los_Angeles\n"
        f"sources: {{roster: {{history_start: 2023-05-09, schedule: {schedule}}}}}"
    )


write_client("{refresh: daily}")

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
finish = threading.Event()
read = threading.Event()
pages = []


class Api(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        pages.append(time.monotonic())
        read.set()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, *_args: object) -> None:
        pass


api = ThreadingHTTPServer(("127.0.0.1", 0), Api)
threading.Thread(target=api.serve_forever, daemon=True).start()


def stage(*_args: object) -> dict[str, int]:
    """An endless list, read as the connectors read one, until told to finish."""
    session = retrying_session()
    while not finish.is_set():
        session.get(f"http://127.0.0.1:{api.server_port}/")
        time.sleep(0.05)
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
    canceled = time.monotonic()
    time.sleep(2)
    # The work stopped, not only its status: one request may be on its way.
    assert pages and max(pages) < canceled + 0.5
    print(f"last request {max(pages) - canceled:+.2f}s from the cancel")
    lines = [
        e["message"] for e in s.dispatch({"op": "logs", "id": a, "limit": 9})["events"]
    ]
    assert "Extraction stopped by the cancel" in lines
    finish.set()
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
    on = s.dispatch({"op": "switch", "on": True})
    assert on["on"] and on["cron"] == "34 6 * * *"

    def next_start(status: dict) -> str:
        return f"{datetime.fromisoformat(status['next']).astimezone(j.ZONE):%H:%M}"

    write_client('{refresh: daily, at: "07:10"}')
    began = time.monotonic()
    moved = s.dispatch({"op": "reread"})
    print(f"new time took {time.monotonic() - began:.2f}s")
    assert moved["cron"] == "10 7 * * *" and next_start(moved) == "07:10"
    write_client("{refresh: hourly}")
    kept = s.dispatch({"op": "reread"})
    assert "one daily time" in kept["refused"] and next_start(kept) == "07:10"
    write_client('{refresh: daily, at: "08:20"}')
    with j.db() as db:
        db.execute("update roster_worker.settings set due=now()-interval '1 day'")
    j.tick()
    j.tick()
    assert len(s.rows()) == 4
    # The late start ran once, then the edited file took over.
    assert next_start(s.latest()) == "08:20"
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
    loaded = s.history(h["historyLoad"]["id"])["loaded"]
    sys.stdout.write(
        f"passed {len(s.rows())} runs {len(builds)} builds {loaded} history days\n"
    )
finally:
    finish.set()
    DBOS.destroy()
