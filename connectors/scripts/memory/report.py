"""Turn memory measurements into tables: python3 report.py DIRECTORY...

Each directory is one measurement by bench.py. Repeats are read together: a
number is their median, with the smallest and largest after it. Memory is in MB
of a million bytes, and is anonymous memory, which only an exit gives back,
unless a column says file cache, which the kernel drops when it needs room.

- idle: the mean before any work.
- peak: the most at any time.
- after_load: the mean once all work is done.
- growth: MB an hour over the last half of the growth phase, if it ran."""

import gzip
import json
import statistics
import sys
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from values import Json, fields, items, number, parse

MB = 1_000_000
# What the measurement itself adds, left out of every total.
HARNESS = {"shopify-fixture", "object-store", "permissions", "buildkit"}
TOTAL = "everything at once"


@dataclass(frozen=True)
class Sample:
    t: float
    held: float
    file: float
    peak: float
    kills: float
    largest: str


@dataclass
class Container:
    name: str
    run: str
    limit: float
    samples: list[Sample]


@dataclass(frozen=True)
class Phase:
    name: str
    start: float
    end: float


class Measurement:
    def __init__(self, folder: Path) -> None:
        marks = parse((folder / "marks.json").read_text())
        self.phases = [
            Phase(str(p["name"]), number(p["start"]), number(p["end"]))
            for p in items(marks["phases"])
        ]
        self.runs = {str(run["runId"]): run for run in items(marks["runs"])}
        described: dict[str, Json] = {}
        samples: dict[str, list[Sample]] = defaultdict(list)
        with gzip.open(folder / "samples.jsonl.gz", "rt") as lines:
            for line in lines:
                record = parse(line)
                if "container" in record:
                    described[str(record["container"])] = record
                else:
                    samples[str(record["id"])].append(_sample(record))
        found = [
            _container(described.get(name, {}), listed)
            for name, listed in samples.items()
        ]
        self.containers = [one for one in found if one.name not in HARNESS]

    def total(self) -> Container:
        """All of them added up, second by second."""
        sums: dict[float, list[float]] = defaultdict(lambda: [0.0, 0.0])
        for one in self.containers:
            for sample in one.samples:
                sums[sample.t][0] += sample.held
                sums[sample.t][1] += sample.file
        added = [Sample(t, held, file, 0, 0, "") for t, (held, file) in sums.items()]
        return Container(TOTAL, "", 0, sorted(added, key=lambda s: s.t))


def _largest(processes: list[Json]) -> str:
    """The largest process and its share of memory, such as ``dbt build 700``."""
    if not processes:
        return ""
    one = max(processes, key=lambda p: number(p["pss"]))
    words = [word.rsplit("/", 1)[-1] for word in str(one["command"]).split()]
    named = [word for word in words if not word.startswith("python")][:2]
    return f"{' '.join(named)} {number(one['pss']) / MB:,.0f}"


def _sample(record: Json) -> Sample:
    held = number(record["anon"]) + number(record["shmem"])
    file = number(record["file"]) - number(record["shmem"])
    peak = number(record["peak"])
    return Sample(
        t=number(record["t"]),
        held=held / MB,
        file=file / MB,
        peak=peak / MB,
        kills=number(record["kills"]),
        largest=_largest(items(record["processes"])),
    )


def _container(described: Json, samples: list[Sample]) -> Container:
    labels = fields(described.get("labels") or {})
    run = str(labels.get("dagster/run_id", ""))
    # A container Compose did not start goes by its image.
    name = labels.get("com.docker.compose.service", described.get("image", "unknown"))
    if labels.get("com.docker.compose.oneoff") == "True":
        name = "permissions"
    if str(name).startswith("moby/buildkit"):
        name = "buildkit"
    limit = number(described.get("limit")) / MB
    return Container("run" if run else str(name), run, limit, samples)


def within(one: Container, phase: Phase, *, last: float = 1) -> list[Sample]:
    """The samples in the ``last`` part of a phase."""
    start = phase.end - (phase.end - phase.start) * last
    return [s for s in one.samples if start <= s.t <= phase.end]


def growth(samples: list[Sample]) -> float:
    """The slope of a straight line through the samples, in MB an hour."""
    return (
        3600
        * statistics.linear_regression(
            [s.t for s in samples], [s.held for s in samples]
        )[0]
    )


def spread(values: Iterable[float]) -> str:
    found = sorted(values)
    if not found:
        return "-"
    middle = f"{statistics.median(found):,.0f}"
    if f"{found[0]:.0f}" == f"{found[-1]:.0f}":
        return middle
    return f"{middle} ({found[0]:,.0f}-{found[-1]:,.0f})"


def table(title: str, header: list[str], rows: list[list[str]]) -> None:
    print(f"### {title}\n\n| {' | '.join(header)} |")
    print("| --- |" + " ---: |" * (len(header) - 1))
    for row in rows:
        print("| " + " | ".join(row) + " |")
    print()


def services(measured: list[Measurement]) -> dict[str, dict[str, list[float]]]:
    found: dict[str, dict[str, list[float]]] = {}
    for one in measured:
        kept = [c for c in one.containers if not c.run]
        for container in [*sorted(kept, key=lambda c: c.name), one.total()]:
            into = found.setdefault(container.name, defaultdict(list))
            into["peak"].append(max(s.held for s in container.samples))
            into["limit"].append(container.limit)
            for phase in one.phases:
                samples = within(container, phase)
                if phase.name in ("idle", "after_load") and samples:
                    into[phase.name].append(statistics.mean(s.held for s in samples))
                    file = statistics.mean(s.file for s in samples)
                    into[f"{phase.name}_file"].append(file)
                if (
                    phase.name == "growth"
                    and len(samples) > 1
                    and container.name != TOTAL
                ):
                    into["growth"].append(growth(within(container, phase, last=0.5)))
    # The total goes last.
    return dict(sorted(found.items(), key=lambda item: item[0] == TOTAL))


def runs(measured: list[Measurement]) -> dict[str, dict[str, list[float]]]:
    found: dict[str, dict[str, list[float]]] = {}
    for one in measured:
        for container in one.containers:
            facts = one.runs.get(container.run)
            if facts is None:
                continue
            label = f"{facts.get('label', '(sensor)')}: {facts['jobName']}"
            into = found.setdefault(label, defaultdict(list))
            into["peak"].append(max(s.held for s in container.samples))
            into["cgroup"].append(max(s.peak for s in container.samples))
            seconds = number(facts.get("endTime")) - number(facts.get("startTime"))
            into["seconds"].append(seconds)
            into["failed"].append(facts["status"] != "SUCCESS")
            into["kills"].append(max(s.kills for s in container.samples))
    return found


def largest(measured: list[Measurement]) -> dict[str, str]:
    """The largest process of each container when it held the most."""
    found: dict[str, tuple[float, str]] = {}
    for one in measured:
        for container in one.containers:
            facts = one.runs.get(container.run, {})
            label = f"{facts.get('label', '(sensor)')}: {facts.get('jobName')}"
            name = label if container.run else container.name
            top = max(container.samples, key=lambda s: s.held)
            found[name] = max(found.get(name, (0.0, "")), (top.held, top.largest))
    return {name: process for name, (_, process) in found.items()}


def together(measured: list[Measurement]) -> dict[str, list[float]]:
    """The most everything held at one moment of each phase."""
    found: dict[str, list[float]] = defaultdict(list)
    for one in measured:
        total = one.total()
        for phase in one.phases:
            if samples := within(total, phase):
                found[phase.name].append(max(s.held for s in samples))
    return found


def main() -> None:
    measured = [Measurement(Path(name)) for name in sys.argv[1:]]
    print(f"{len(measured)} measurements. Memory in MB.\n")
    columns = ["idle", "peak", "after_load", "growth", "after_load_file", "limit"]
    held = services(measured)
    process = largest(measured)
    table(
        "Services",
        ["service", *columns[:4], "file cache after_load", "limit"]
        + ["largest process at peak"],
        [
            [name, *(spread(v[c]) for c in columns), process.get(name, "")]
            for name, v in held.items()
        ],
    )
    work = runs(measured)
    table(
        "Runs, each in its own container",
        ["scenario: job", "n", "peak", "with file cache", "seconds", "failed", "kills"]
        + ["largest process at peak"],
        [
            [name, str(len(v["peak"])), spread(v["peak"]), spread(v["cgroup"])]
            + [spread(v["seconds"]), f"{sum(v['failed'])}", f"{sum(v['kills']):.0f}"]
            + [process.get(name, "")]
            for name, v in work.items()
        ],
    )
    phases = together(measured)
    rows = [[name, spread(values)] for name, values in phases.items()]
    table("Everything at once, the most in each phase", ["phase", "peak"], rows)
    summary = {"services": held, "runs": work, "phases": phases}
    _ = Path("summary.json").write_text(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
