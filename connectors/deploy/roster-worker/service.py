"""Private per-stack socket. The Dipper commands own authorization and input schemas."""

from __future__ import annotations

import json
import logging
import os
import re
import signal
import socketserver
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import jobs as j
import warehouse as wh
from psycopg.rows import dict_row

LOG = logging.getLogger(__name__)
SOCKET = Path("/control/worker.sock")
GATE = Path("/control/active")
NAME = "roster_load"
SCHEDULE = "roster_refresh_schedule"
STOP = threading.Event()


def rows(where: str = "true", args: tuple = (), limit: int = 500) -> list[dict]:
    with j.db() as c:
        return (
            c.cursor(row_factory=dict_row)
            .execute(
                f"select * from roster_worker.runs where {where} order by "
                "enqueued desc limit %s",
                (*args, limit),
            )
            .fetchall()
        )


def run(r: dict) -> dict:
    data = {
        "id": j.PREFIX + r["token"],
        "job": NAME,
        "status": r["state"],
        "queuedAt": r["enqueued"].isoformat(),
    }
    for prop, col in [("startedAt", "started"), ("endedAt", "finished")]:
        if r[col]:
            data[prop] = r[col].isoformat()
    if r["committed"]:
        data["cancelable"] = False
    if r["actor"]:
        data["startedBy"] = r["actor"]
    if r["origin"] == "schedule":
        data["schedule"] = SCHEDULE
    if r["batch"]:
        data["backfill"] = True
    if r["build_id"]:
        data["about"] = "Roster and dbt_build " + r["build_id"]
    if r["state"] == "failed":
        data["reason"] = "Roster failed. See the run log for the failing phase."
    return data


def get(token: str) -> dict | None:
    found = rows("token=%s", (token,))
    return run(found[0]) if found else None


def latest() -> dict:
    with j.db() as c:
        on, due = c.execute("select enabled,due from roster_worker.settings").fetchone()
    last = rows(limit=1)
    return {
        "on": on,
        "next": due.isoformat() if due else None,
        "last": run(last[0]) if last else None,
    }


def ranges(selected: set[date], max_days: int) -> list[list[date]]:
    spans = []
    for day in sorted(selected):
        if (
            spans
            and spans[-1][1] + timedelta(days=1) == day
            and (day - spans[-1][0]).days < max_days
        ):
            spans[-1][1] = day
        else:
            spans.append([day, day])
    return spans


def history(batch: str) -> dict | None:
    found = rows("batch=%s", (batch,), 5000)
    if not found:
        return None
    counts = {"loaded": 0, "canceled": 0, "failed": 0, "days": 0}
    for r in found:
        n = (r["last_day"] - r["first_day"]).days + 1
        counts["days"] += n
        if r["committed"]:
            counts["loaded"] += n
        elif r["state"] in ("failed", "canceled"):
            counts[r["state"]] += n
    active = any(not r["finished"] for r in found)
    status = (
        "running"
        if active
        else (
            "failed"
            if any(r["state"] == "failed" for r in found)
            else ("canceled" if counts["canceled"] else "succeeded")
        )
    )
    data = {
        "id": batch,
        "status": status,
        "from": str(min(r["first_day"] for r in found)),
        "to": str(max(r["last_day"] for r in found)),
        "startedAt": found[-1]["enqueued"].isoformat(),
        **counts,
    }
    if not active:
        data["endedAt"] = max(r["finished"] for r in found).isoformat()
    if found[-1]["actor"]:
        data["startedBy"] = found[-1]["actor"]
    return data


def history_days() -> tuple[date, set[date], set[date]]:
    today = datetime.now(j.ZONE).date()
    days = {j.FIRST + timedelta(days=i) for i in range((today - j.FIRST).days + 1)}
    loaded = days.intersection(*(set(d) for d in wh.days()))
    return today, days, loaded


def overview() -> dict:
    today, days, loaded = history_days()
    missing = days - loaded
    with j.db() as c:
        ids = c.execute(
            "select batch from roster_worker.runs where batch is not null "
            "group by batch order by max(enqueued) desc limit 5"
        ).fetchall()
    return {
        "load": NAME,
        "days": {
            "first": str(j.FIRST),
            "last": str(today),
            "perRun": 3,
            "loaded": len(loaded),
            "missingDays": len(missing),
            "missing": [
                {"from": str(a), "to": str(b)} for a, b in ranges(missing, 100000)[:20]
            ],
        },
        "historyLoads": [history(key) for (key,) in ids],
    }


def start_history(data: dict) -> dict:
    if rows("finished is null and batch is not null", limit=1):
        raise ValueError("History already running")
    today, days, loaded = history_days()
    first = date.fromisoformat(data.get("from") or str(j.FIRST))
    last = date.fromisoformat(data.get("to") or str(today))
    if not j.FIRST <= first <= last <= today:
        raise ValueError("Outside history")
    wanted = {d for d in days if first <= d <= last}
    selected = wanted if data.get("reload") is True else wanted - loaded
    spans = ranges(selected, 3)
    result = {"alreadyLoaded": len(wanted - selected), "runs": len(spans)}
    if spans:
        batch = "history-" + uuid4().hex
        with j.ENGINE.begin() as c:
            for i, (a, b) in enumerate(spans):
                j.enqueue(
                    c, "history", data.get("actor"), batch, a, b, i == len(spans) - 1
                )
        result["historyLoad"] = history(batch)
    return result


def dispatch(req: dict) -> object:
    op = req["op"]
    if op == "status":
        return latest()
    if op == "active":
        return [run(r) for r in rows("finished is null", limit=5000)]
    if op == "history":
        return overview()
    if op == "past":
        since = datetime.fromisoformat(req["since"])
        until = (
            datetime.fromisoformat(req["until"])
            if req.get("until")
            else datetime.now(j.ZONE)
        )
        found = rows(
            "coalesce(finished,now())>=%s and enqueued<%s", (since, until), 501
        )
        return {"runs": [run(r) for r in found[:500]], "truncated": len(found) > 500}
    if op in ("get", "logs", "cancel"):
        return run_command(req)
    return change(req)


def run_command(req: dict) -> object:
    op = req["op"]
    if not re.fullmatch("roster-[a-f0-9]{32}", req["id"]):
        raise ValueError("run")
    token = req["id"][len(j.PREFIX) :]
    if op == "get":
        return get(token)
    if op == "logs":
        if not get(token):
            return None
        n = min(500, max(1, int(req["limit"])))
        with j.db() as c:
            found = c.execute(
                "select at,message from roster_worker.logs where "
                "token=%s order by seq desc limit %s",
                (token, n + 1),
            ).fetchall()
        return {
            "events": [
                {
                    "at": t.isoformat(),
                    "message": m,
                    "level": "INFO",
                    "kind": "LogMessage",
                }
                for t, m in reversed(found[:n])
            ],
            "earlier": len(found) > n,
        }
    if j.cancel(token):
        return {"canceled": True}
    return {
        "canceled": False,
        "reason": "The run has ended or its data already committed.",
    }


def change(req: dict) -> object:
    op = req["op"]
    if op in ("batch", "cancelBatch"):
        key = req["id"]
        if not re.fullmatch("history-[a-f0-9]{32}", key):
            raise ValueError("batch")
        if op == "cancelBatch":
            for r in rows("batch=%s and finished is null", (key,), 5000):
                j.cancel(r["token"])
        return history(key)
    if not GATE.is_file():
        raise ValueError("Not activated")
    if op == "switch" and isinstance(req["on"], bool):
        j.switch(req["on"])
        return latest()
    if op == "backfill":
        return start_history(req)
    if op == "start":
        with j.ENGINE.begin() as c:
            token = j.enqueue(c, "manual", req.get("actor"))
        return get(token)
    raise ValueError("Unsupported command")


class Handler(socketserver.StreamRequestHandler):
    def handle(self) -> None:
        self.connection.settimeout(15)
        try:
            req = json.loads(self.rfile.readline(8192))
            with j.LOCK:
                response = {"value": dispatch(req)}
        except Exception as e:  # noqa: BLE001 - never log client exception bodies
            LOG.error("request failed: %s", type(e).__name__)
            response = {"error": "Load worker refused the operation"}
        self.wfile.write(json.dumps(response).encode() + b"\n")


def main() -> None:
    # Never let a second live process recover this executor's in-flight steps.
    with j.db() as owner:
        owner.autocommit = True
        if not owner.execute("select pg_try_advisory_lock(1948265441)").fetchone()[0]:
            raise RuntimeError("Roster already running")
        j.boot()
        SOCKET.unlink(missing_ok=True)
        with socketserver.ThreadingUnixStreamServer(str(SOCKET), Handler) as server:
            os.chmod(SOCKET, 0o660)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            signal.signal(signal.SIGTERM, lambda *_: STOP.set())
            LOG.info("ready")
            next_clean = 0
            while not STOP.wait(2):
                owner.execute("select 1")
                with j.LOCK:
                    j.settle()
                    if GATE.is_file():
                        j.tick()
                if time.monotonic() >= next_clean:
                    next_clean = time.monotonic() + 300
                    with j.db() as c:
                        abandoned = c.execute(
                            "select name from roster_worker.stages join "
                            "roster_worker.runs using(token) "
                            "where finished<now()-interval '30 minutes' limit 5"
                        ).fetchall()
                    for (name,) in abandoned:
                        try:
                            j.remove(name)
                        except Exception:  # noqa: BLE001 - never log client exception bodies
                            LOG.warning("cleanup deferred")
            server.shutdown()
            j.DBOS.destroy()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 - never log client exception bodies
        import traceback

        LOG.error(
            "stopped: %s at %s",
            type(exc).__name__,
            [
                (os.path.basename(f.filename), f.lineno)
                for f in traceback.extract_tb(exc.__traceback__)[-6:]
            ],
        )
        os._exit(1)
