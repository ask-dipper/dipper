"""Record every container's memory once a second, as root on a Linux host.

    sudo python3 sampler.py OUTPUT.jsonl.gz [--every SECONDS] [--processes SECONDS]

Reads cgroup v2 and /proc only. ``anon`` is memory only a restart or an exit
gives back; ``file`` is page cache the kernel can drop, except ``shmem``."""

import argparse
import gzip
import json
import signal
import subprocess
import threading
import time
from pathlib import Path

CGROUPS = Path("/sys/fs/cgroup/system.slice")
STAT = ("anon", "file", "shmem", "inactive_file", "file_mapped", "kernel", "slab")
ENGINE = ("dockerd", "containerd", "containerd-shim")


def number(path: Path) -> int:
    try:
        text = path.read_text().strip()
    except OSError:
        return -1
    return int(text) if text.isdigit() else -1


def pairs(path: Path) -> dict[str, int]:
    try:
        lines = path.read_text().splitlines()
    except OSError:
        return {}
    return {name: int(value) for name, value in (line.split() for line in lines)}


def rollup(pid: str) -> dict[str, int]:
    """One process's proportional and private memory, in KiB."""
    found: dict[str, int] = {}
    try:
        text = Path(f"/proc/{pid}/smaps_rollup").read_text()
    except OSError:
        return found
    for line in text.splitlines()[1:]:
        name, value = line.split(":")
        if name in ("Rss", "Pss", "Pss_Anon", "Private_Dirty", "Private_Clean"):
            found[name] = int(value.split()[0])
    return found


def command(pid: str) -> str:
    try:
        raw = Path(f"/proc/{pid}/cmdline").read_bytes()
    except OSError:
        return ""
    return raw.replace(b"\0", b" ").decode(errors="replace").strip()[:160]


def processes(group: Path) -> list[dict[str, object]]:
    try:
        pids = (group / "cgroup.procs").read_text().split()
    except OSError:
        return []
    return [{"pid": int(p), "cmd": command(p), **rollup(p)} for p in pids]


def engine() -> dict[str, int]:
    """What Docker itself holds, in KiB, by program."""
    totals: dict[str, int] = {}
    for folder in Path("/proc").iterdir():
        if not folder.name.isdigit():
            continue
        try:
            name = (folder / "comm").read_text().strip()
        except OSError:
            continue
        for program in ENGINE:
            if name == program[:15]:
                pss = rollup(folder.name).get("Pss", 0)
                totals[program] = totals.get(program, 0) + pss
    return totals


def meminfo() -> dict[str, int]:
    lines = Path("/proc/meminfo").read_text().splitlines()
    wanted = {"MemTotal", "MemAvailable", "MemFree", "Cached", "AnonPages"}
    found = (line.split(":") for line in lines)
    return {name: int(value.split()[0]) for name, value in found if name in wanted}


class Sampler:
    def __init__(self, output: str) -> None:
        self.file = gzip.open(output, "wt")  # noqa: SIM115 - open until stopped
        self.lock = threading.Lock()
        self.known: set[str] = set()
        self.stopped = False

    def stop(self, *_: object) -> None:
        # Only a flag: a handler that takes a lock can wait on itself.
        self.stopped = True

    def write(self, record: dict[str, object]) -> None:
        with self.lock:
            self.file.write(json.dumps(record, separators=(",", ":")) + "\n")

    def inspect(self, name: str) -> None:
        form = (
            '{"name":{{json .Name}},"labels":{{json .Config.Labels}},'
            '"limit":{{.HostConfig.Memory}},"image":{{json .Config.Image}}}'
        )
        shown = subprocess.run(
            ["docker", "inspect", "--format", form, name],
            capture_output=True,
            text=True,
            check=False,
        )
        if shown.returncode == 0:
            self.write({"container": name, **json.loads(shown.stdout)})

    def sample(self, group: Path, now: float, with_processes: bool) -> None:
        name = group.name.removeprefix("docker-").removesuffix(".scope")
        if name not in self.known:
            self.known.add(name)
            threading.Thread(target=self.inspect, args=(name,), daemon=True).start()
        stat = pairs(group / "memory.stat")
        if not stat:
            return
        record: dict[str, object] = {
            "t": round(now, 2),
            "id": name,
            "current": number(group / "memory.current"),
            "peak": number(group / "memory.peak"),
            "swap": number(group / "memory.swap.current"),
            "oom": pairs(group / "memory.events").get("oom_kill", 0),
            **{key: stat.get(key, 0) for key in STAT},
        }
        if with_processes:
            record["procs"] = processes(group)
        self.write(record)

    def run(self, every: float, each: float) -> None:
        last = 0.0
        while not self.stopped:
            now = time.time()
            detailed = now - last >= each
            for group in CGROUPS.glob("docker-*.scope"):
                self.sample(group, now, detailed)
            host: dict[str, object] = {"t": round(now, 2), "host": meminfo()}
            if detailed:
                last = now
                host["engine"] = engine()
            self.write(host)
            time.sleep(max(0.0, every - (time.time() - now)))
        with self.lock:
            self.file.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output")
    parser.add_argument("--every", type=float, default=1.0)
    parser.add_argument("--processes", type=float, default=1.0)
    chosen = parser.parse_args()
    sampler = Sampler(chosen.output)
    for name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(name, sampler.stop)
    sampler.run(chosen.every, chosen.processes)


if __name__ == "__main__":
    main()
