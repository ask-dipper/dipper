"""The real job shell around a source and warehouse that are files in FAKE."""

import fcntl
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, "/worker")
import job as real

FAKE = Path(os.environ["FAKE"])


def gate(token: str, want: str) -> str:
    """The first of a cancel and a commit to get here decides, as at the warehouse."""
    with (FAKE / "gate").open("a+") as file:
        fcntl.flock(file, fcntl.LOCK_EX)
        file.seek(0)
        known = json.loads(file.read() or "{}")
        known.setdefault(token, "claimed")
        if want != "claimed" and known[token] == "claimed":
            known[token] = want
        file.truncate(0)
        file.write(json.dumps(known))
        return known[token]


def mode() -> str:
    return (FAKE / "mode").read_text() if (FAKE / "mode").exists() else ""


def claim(job: dict) -> dict | None:
    if job["source"] == "roster" and gate(job["token"], "claimed") != "claimed":
        return None
    with (FAKE / "claims").open("a") as file:
        file.write(f"{job['source']} {'audit' if job['audit'] else 'refresh'}\n")
    days = [job.get("first"), job.get("last")]
    part = {"start": "2026-01-01T00:00:00+00:00", "end": "2026-01-02T00:00:00+00:00"}
    first = {**part, "days": days}
    if mode() == "parts":
        # The first part needs no FAKE/go, so a test can act between the two.
        return {"parts": [{**first, "free": True}, first]}
    return {"parts": [first]}


def read(job: dict) -> dict:
    """Read a page every 50 ms until FAKE/go exists. FAKE/mode breaks it."""
    pid, token = os.getpid(), job["token"]
    (FAKE / "pid").write_text(str(pid))
    tries = len(list(FAKE.glob(f"try-{token}-*")))
    (FAKE / f"try-{token}-{tries}").touch()
    how = mode()
    if how == "fail" and tries == 0:
        raise KeyError("a secret the host must never hear")
    if how == "refuse":
        from settings import Refused

        raise Refused("The key needs replacing.")
    with (FAKE / "reads").open("a") as file:
        file.write(f"start {job['source']}\n")
    while not (job["part"].get("free") or (FAKE / "go").exists()):
        if real.STOP.is_set() and how != "deaf":
            raise RuntimeError("stopped")
        with (FAKE / "pages").open("a") as pages:
            pages.write(f"{pid} {time.time()}\n")
        time.sleep(0.05)
    with (FAKE / "reads").open("a") as file:
        file.write(f"end {job['source']}\n")
    return {"counts": {"contacts": 15}}


def publish(job: dict) -> dict:
    (FAKE / "publishing").touch()
    time.sleep(float(os.environ.get("PUBLISH_SECONDS", "0")))
    if job["source"] != "roster":
        return {"state": "published"}
    state = gate(job["token"], "published")
    time.sleep(float(os.environ.get("PUBLISH_SECONDS", "0")))
    return {"state": state}


def revoke(job: dict) -> dict:
    return {"state": gate(job["token"], "revoked")}


def cleanup(job: dict) -> dict:
    with (FAKE / "dropped").open("a") as file:
        file.write(job["stage"] + "\n")
    return {}


def loaded(_job: dict) -> list[str]:
    return ["2026-12-01", "2026-12-02"]


if __name__ == "__main__":
    chosen = real.operation
    fakes = {f.__name__: f for f in (claim, read, publish, revoke, cleanup, loaded)}
    real.operation = lambda job: fakes.get(job["op"]) or chosen(job)
    real.main()
    os._exit(0)
