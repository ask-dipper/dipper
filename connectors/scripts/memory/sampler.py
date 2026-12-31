"""Record every container's memory once a second, as root on a Linux host.

    sudo python3 sampler.py OUTPUT.jsonl.gz OWNER

Reads cgroup v2 and /proc only, and gives the file to the user ID OWNER when it
is stopped. It lists no names, so a container nobody told it about counts too."""

import gzip
import json
import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import TextIO

from values import Json, parse

CGROUPS = Path("/sys/fs/cgroup/system.slice")
STAT = ("anon", "file", "shmem")
DESCRIBE = (
    '{"labels":{{json .Config.Labels}},"limit":{{.HostConfig.Memory}},'
    '"image":{{json .Config.Image}}}'
)


def read(path: Path) -> str:
    """The file's text, or nothing once its container or process is gone."""
    try:
        return path.read_text()
    except OSError:
        return ""


def pairs(path: Path) -> dict[str, int]:
    lines = [line.split() for line in read(path).splitlines()]
    return {name: int(value) for name, value in lines}


def number(path: Path) -> int:
    text = read(path).strip()
    return int(text) if text.isdigit() else 0


def process(pid: str) -> Json:
    """One process's command and its share of memory (PSS), in bytes."""
    command = read(Path(f"/proc/{pid}/cmdline")).replace("\0", " ").strip()
    share = 0
    for line in read(Path(f"/proc/{pid}/smaps_rollup")).splitlines():
        if line.startswith("Pss:"):
            share = int(line.split()[1]) * 1024
    return {"command": command[:120], "pss": share}


class Sampler:
    def __init__(self, file: TextIO) -> None:
        self.file = file
        self.lock = threading.Lock()
        self.known: set[str] = set()
        self.stopped = False

    def stop(self, *_: object) -> None:
        # Only a flag: a handler that takes a lock can wait on itself.
        self.stopped = True

    def write(self, record: Json) -> None:
        with self.lock:
            if not self.file.closed:
                _ = self.file.write(json.dumps(record, separators=(",", ":")) + "\n")

    def describe(self, container: str) -> None:
        command = ["docker", "inspect", "--format", DESCRIBE, container]
        shown = subprocess.run(command, capture_output=True, text=True, check=False)
        if shown.returncode == 0:
            self.write({"container": container, **parse(shown.stdout)})

    def sample(self, group: Path, now: float) -> None:
        container = group.name.removeprefix("docker-").removesuffix(".scope")
        if container not in self.known:
            self.known.add(container)
            args = (container,)
            threading.Thread(target=self.describe, args=args, daemon=True).start()
        stat = pairs(group / "memory.stat")
        if not stat:
            return
        self.write(
            {
                "id": container,
                "t": now,
                "peak": number(group / "memory.peak"),
                "kills": pairs(group / "memory.events").get("oom_kill", 0),
                **{key: stat.get(key, 0) for key in STAT},
                "processes": [
                    process(pid) for pid in read(group / "cgroup.procs").split()
                ],
            }
        )

    def run(self) -> None:
        while not self.stopped:
            now = time.time()
            for group in CGROUPS.glob("docker-*.scope"):
                self.sample(group, round(now, 1))
            time.sleep(max(0.0, 1 - (time.time() - now)))


def main() -> None:
    output, owner = sys.argv[1:]
    with gzip.open(output, "wt") as file:
        sampler = Sampler(file)
        for name in (signal.SIGTERM, signal.SIGINT):
            _ = signal.signal(name, sampler.stop)
        sampler.run()
    os.chown(output, int(owner), -1)


if __name__ == "__main__":
    main()
