"""Turn measurements into tables: python3 report.py DIRECTORY...

Repeats of one scenario are read together, and each number is their median with
the smallest and largest after it. Memory is in MB of a million bytes.

- held: anonymous memory plus shared memory, which only an exit gives back.
- working: the cgroup's memory less file pages not used lately.
- peak: the cgroup's own high-water mark, page cache included, read each second."""

import gzip
import json
import statistics
import sys
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

MB = 1_000_000
QUIET = {"idle", "after_each", "after_load"}
FIXTURES = {"shopify-fixture", "object-store", "permissions"}
KINDS = (
    ("api execute_run", "Dagster run"),
    ("api grpc", "code server"),
    ("dagster-webserver", "webserver"),
    ("dagster-daemon", "daemon"),
    ("code_child", "pipe child"),
    ("postgres", "postgres"),
    ("dbt", "dbt"),
)
Json = dict[str, object]


def kind(command: str) -> str:
    for text, name in KINDS:
        if text in command:
            return name
    return command.split(" ")[0].rsplit("/", 1)[-1] or "?"


class Measurement:
    def __init__(self, folder: Path) -> None:
        marks = json.loads((folder / "marks.json").read_text())
        self.phases = marks["phases"]
        self.runs = {run["runId"]: run for run in marks["runs"]}
        self.names: dict[str, str] = {}
        self.run_of: dict[str, str] = {}
        self.samples: dict[str, list[Json]] = defaultdict(list)
        self.host: list[Json] = []
        with gzip.open(folder / "samples.jsonl.gz", "rt") as lines:
            try:
                for line in lines:
                    self._read(json.loads(line))
            except (EOFError, json.JSONDecodeError):
                print(f"{folder}: samples end early", file=sys.stderr)

    def _read(self, record: Json) -> None:
        if "container" in record:
            labels = record["labels"] or {}
            name = str(record["container"])
            if "dagster/run_id" in labels:
                self.run_of[name] = labels["dagster/run_id"]
                self.names[name] = "run"
            elif labels.get("com.docker.compose.oneoff") == "True":
                self.names[name] = "harness"
            else:
                service = labels.get("com.docker.compose.service", "harness")
                self.names[name] = "harness" if service in FIXTURES else service
        elif "host" in record:
            self.host.append(record)
        else:
            self.samples[str(record["id"])].append(record)

    def services(self) -> dict[str, list[Json]]:
        return {
            self.names[name]: found
            for name, found in self.samples.items()
            if self.names.get(name, "harness") not in ("run", "harness")
        }

    def within(self, found: list[Json], phase: str, skip: float = 30) -> list[Json]:
        for mark in self.phases:
            if mark["name"] == phase:
                start, end = mark["start"] + skip, mark["end"]
                return [item for item in found if start <= item["t"] <= end]
        return []


def held(sample: Json) -> float:
    return (sample["anon"] + sample["shmem"]) / MB


def working(sample: Json) -> float:
    return (sample["current"] - sample["inactive_file"]) / MB


def spread(values: Iterable[float], digits: int = 0) -> str:
    found = sorted(values)
    if not found:
        return "-"
    middle = f"{statistics.median(found):.{digits}f}"
    if len(found) == 1:
        return middle
    return f"{middle} ({found[0]:.{digits}f}-{found[-1]:.{digits}f})"


def table(header: str, rows: list[list[str]]) -> None:
    names = header.split(",")
    print("| " + " | ".join(names) + " |")
    print("| --- |" + " ---: |" * (len(names) - 1))
    for row in rows:
        print("| " + " | ".join(row) + " |")
    print()


def idle(measured: list[Measurement]) -> None:
    phases: dict[str, None] = {}
    for one in measured:
        phases |= dict.fromkeys(p["name"] for p in one.phases if p["name"] in QUIET)
    for phase in phases:
        print(f"### Idle: {phase}\n")
        numbers: dict[str, list[list[float]]] = defaultdict(lambda: [[], [], [], []])
        for one in measured:
            totals = [0.0] * 4
            for service, samples in one.services().items():
                found = one.within(samples, phase)
                if not found:
                    continue
                values = [
                    statistics.mean(held(s) for s in found),
                    statistics.mean(working(s) for s in found),
                    statistics.mean(s["file"] / MB for s in found),
                    statistics.mean(s["kernel"] / MB for s in found),
                ]
                for i, value in enumerate(values):
                    numbers[service][i].append(value)
                    totals[i] += value
            for i, value in enumerate(totals):
                numbers["**all**"][i].append(value)
        rows = [
            [name, *(spread(column) for column in columns)]
            for name, columns in sorted(numbers.items())
        ]
        table("service,held,working,file cache,kernel", rows)


def processes(measured: list[Measurement], phase: str) -> None:
    """The processes behind each service at the end of a phase."""
    shares: dict[tuple[str, str], list[float]] = defaultdict(list)
    counts: dict[tuple[str, str], int] = {}
    for one in measured:
        for service, samples in one.services().items():
            found = [s for s in one.within(samples, phase) if s.get("procs")]
            if not found:
                continue
            sums: dict[str, float] = defaultdict(float)
            for process in found[-1]["procs"]:
                sums[kind(process["cmd"])] += process.get("Pss", 0) * 1024 / MB
            for name, value in sums.items():
                shares[service, name].append(value)
                counts[service, name] = sum(
                    kind(p["cmd"]) == name for p in found[-1]["procs"]
                )
    print(f"### Processes: {phase}\n")
    rows = [
        [f"{service}: {name}", str(counts[service, name]), spread(values)]
        for (service, name), values in sorted(shares.items())
    ]
    table("process,count,PSS", rows)


def run_rows(one: Measurement) -> Iterable[tuple[str, str, Json]]:
    for name, run in one.run_of.items():
        samples = one.samples.get(name)
        facts = one.runs.get(run)
        if not samples or not facts:
            continue
        ends: dict[str, float] = defaultdict(float)
        for sample in samples:
            sums: dict[str, float] = defaultdict(float)
            for process in sample.get("procs", []):
                sums[kind(process["cmd"])] += process.get("Pss", 0) * 1024 / MB
            for program, value in sums.items():
                ends[program] = max(ends[program], value)
        yield (
            str(facts.get("label", "(sensor)")),
            str(facts.get("jobName")),
            {
                "held": max(held(s) for s in samples),
                "working": max(working(s) for s in samples),
                "peak": max(s["peak"] for s in samples) / MB,
                "seconds": (facts.get("endTime") or 0) - (facts.get("startTime") or 0),
                "container": samples[-1]["t"] - samples[0]["t"],
                "status": facts.get("status"),
                "oom": max(s["oom"] for s in samples),
                "swap": max(s["swap"] for s in samples) / MB,
                "programs": dict(ends),
            },
        )


def runs(measured: list[Measurement]) -> None:
    grouped: dict[tuple[str, str], list[Json]] = {}
    for one in measured:
        for label, job, facts in run_rows(one):
            grouped.setdefault((label, job), []).append(facts)
    rows = []
    for (label, job), found in grouped.items():
        programs = {name for facts in found for name in facts["programs"]}
        by_program = [
            (
                name,
                statistics.median(facts["programs"].get(name, 0) for facts in found),
            )
            for name in programs
        ]
        text = ", ".join(
            f"{name} {value:.0f}"
            for name, value in sorted(by_program, key=lambda item: -item[1])
            if value > 5
        )
        failed = sum(facts["status"] != "SUCCESS" for facts in found)
        rows.append(
            [
                f"{label}: {job}",
                str(len(found)),
                *(spread(f[key] for f in found) for key in ("held", "working", "peak")),
                spread(f["seconds"] for f in found),
                spread(f["container"] for f in found),
                f"{failed} / {sum(f['oom'] for f in found)}",
                text,
            ]
        )
    print("### Runs: the most each reached\n")
    table(
        "run,n,held,working,peak,run s,container s,failed / OOM kills,PSS by program",
        rows,
    )


def together(measured: list[Measurement]) -> None:
    """The most the services and all runs held at one moment, by phase."""
    found: dict[str, list[list[float]]] = {}
    for one in measured:
        sums: dict[float, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])
        for name, samples in one.samples.items():
            if one.names.get(name, "harness") == "harness":
                continue
            for sample in samples:
                now = sums[sample["t"]]
                now[0] += held(sample)
                now[1] += working(sample)
                now[2] += one.names[name] == "run"
        for phase in one.phases:
            inside = [
                value
                for at, value in sums.items()
                if phase["start"] <= at <= phase["end"]
            ]
            if inside:
                columns = found.setdefault(phase["name"], [[], [], [], []])
                for i in (0, 1, 2):
                    columns[i].append(max(value[i] for value in inside))
                columns[3].append(phase["end"] - phase["start"])
    print("### The whole stack: the most at one moment\n")
    rows = [
        [name, *(spread(column) for column in columns)]
        for name, columns in found.items()
    ]
    table("phase,held,working,run containers,seconds", rows)


def services_peak(measured: list[Measurement]) -> None:
    peaks: dict[str, list[list[float]]] = defaultdict(lambda: [[], [], []])
    for one in measured:
        for service, samples in one.services().items():
            peaks[service][0].append(max(held(s) for s in samples))
            peaks[service][1].append(max(working(s) for s in samples))
            peaks[service][2].append(max(s["oom"] for s in samples))
    print("### Services: the most each reached at any time\n")
    rows = [
        [name, *(spread(column) for column in columns)]
        for name, columns in sorted(peaks.items())
    ]
    table("service,held,working,OOM kills", rows)


def trend(measured: list[Measurement]) -> None:
    """Held memory by ten-minute step from the first sample of each service."""
    for one in measured:
        rows = []
        for service, samples in sorted(one.services().items()):
            first = samples[0]["t"]
            steps: dict[int, list[float]] = defaultdict(list)
            for sample in samples:
                steps[int((sample["t"] - first) // 600)].append(held(sample))
            rows.append(
                [
                    service,
                    *(f"{statistics.mean(v):.0f}" for _, v in sorted(steps.items())),
                ]
            )
        width = max(len(row) for row in rows)
        print(f"### Held by ten minutes ({len(one.runs)} runs)\n")
        table(
            ",".join(["service", *(f"{10 * i}" for i in range(width - 1))]),
            [row + [""] * (width - len(row)) for row in rows],
        )


def engine(measured: list[Measurement]) -> None:
    rows = []
    for one in measured:
        found = [h for h in one.host if "engine" in h]
        last = found[-1]
        rows.append(
            [
                "Docker",
                *(f"{last['engine'].get(n, 0) * 1024 / MB:.0f}" for n in ENGINE),
                f"{min(h['host']['MemAvailable'] for h in one.host) * 1024 / MB:.0f}",
            ]
        )
    print("### Docker's own processes (PSS), and the least memory the host had free\n")
    table("host,dockerd,containerd,shims,least available", rows)


ENGINE = ("dockerd", "containerd", "containerd-shim")


def main() -> None:
    measured = [Measurement(Path(name)) for name in sys.argv[1:]]
    print(f"{len(measured)} measurements\n")
    idle(measured)
    first = [p["name"] for p in measured[0].phases if p["name"] in QUIET]
    for phase in {*first[:1], *first[-1:]}:
        processes(measured, phase)
    services_peak(measured)
    runs(measured)
    together(measured)
    engine(measured)
    if any(p["name"] == "growth" for p in measured[0].phases):
        trend(measured)


if __name__ == "__main__":
    main()
