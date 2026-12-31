"""Measure where the Dipper Connectors stack's memory goes, on made-up data.

    python3 scripts/memory/bench.py OUTPUT [--growth MINUTES]

Run it from connectors/ on a throwaway Linux machine with sudo, Docker and
cgroup v2, as .github/workflows/connectors-memory.yml does: it cuts every
container off from the internet and leaves the stack up. It runs each entry of
scenarios.py and writes samples.jsonl.gz and marks.json to OUTPUT, which
report.py turns into tables. Growth, when asked for, repeats small runs."""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import cast

from dagster_api import Dagster
from scenarios import COMMIT, GROWTH, SCENARIOS, Job, Scenario
from stack import PORT, Stack
from values import Json

SAMPLER = Path(__file__).resolve().parent / "sampler.py"
IDLE_SECONDS = 180


class Bench:
    def __init__(self, output: Path, work: Path) -> None:
        self.output = output
        self.stack = Stack(work)
        self.dagster = Dagster(PORT)
        self.phases: list[Json] = []
        self.runs: dict[str, Json] = {}
        self.faults: list[str] = []

    def save(self) -> None:
        for run in self.dagster.runs() if self.dagster.places else []:
            name = str(run["runId"])
            self.runs[name] = self.runs.get(name, {}) | run
        marks = {"phases": self.phases, "runs": list(self.runs.values())}
        _ = (self.output / "marks.json").write_text(json.dumps(marks, indent=1))

    @contextmanager
    def phase(self, name: str) -> Generator[None]:
        began = time.time()
        print(f"== {name}", flush=True)
        try:
            yield
        finally:
            self.phases.append({"name": name, "start": began, "end": time.time()})
            self.save()

    def start(self, label: str, jobs: tuple[Job, ...]) -> list[str]:
        ids: list[str] = []
        for job in jobs:
            config = {
                name: self.stack.commit if value == COMMIT else value
                for name, value in job.config.items()
            }
            ids.append(self.dagster.launch(Job(job.name, job.tags, job.op, config)))
            self.runs[ids[-1]] = {"runId": ids[-1], "label": label}
        return ids

    def scenario(self, scenario: Scenario) -> None:
        if scenario.copies > 1:
            with self.phase("(copy orders)"):
                self.stack.copy_orders(scenario.copies)
        with self.phase(scenario.name):
            done = self.dagster.wait(*self.start(scenario.name, scenario.jobs))
        for run in done:
            if run["status"] != "SUCCESS":
                name = str(run["runId"])
                self.runs[name]["failure"] = self.dagster.failure(name)
                print(f"   {run['jobName']}: {self.runs[name]['failure']}", flush=True)
                if not scenario.may_fail:
                    self.faults.append(f"{scenario.name}: {run['jobName']}")
        time.sleep(5)

    def rest(self, name: str) -> None:
        with self.phase("(settle)"):
            self.dagster.settle()
        with self.phase(name):
            time.sleep(IDLE_SECONDS)

    def measure(self, growth: float) -> None:
        with self.phase("(start)"):
            self.stack.up()
            self.dagster.connect()
        self.rest("idle")
        for scenario in SCENARIOS:
            self.scenario(scenario)
        self.rest("after_load")
        if growth:
            until = time.time() + growth * 60
            with self.phase("growth"):
                while time.time() < until:
                    _ = self.dagster.wait(*self.start("growth", GROWTH))
        self.save()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    _ = parser.add_argument("output", type=Path)
    _ = parser.add_argument("--growth", type=float, default=0, help="minutes")
    chosen = parser.parse_args()
    output, growth = cast(Path, chosen.output), cast(float, chosen.growth)
    output.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp()) / "work"
    work.mkdir()
    bench = Bench(output, work)
    bench.stack.build()
    samples = output / "samples.jsonl.gz"
    watch = ["sudo", sys.executable, str(SAMPLER), str(samples), str(os.getuid())]
    sampler = subprocess.Popen(watch)
    try:
        bench.measure(growth)
    except BaseException:
        names = ("webserver", "daemon", "ingestion", "transformations")
        bench.stack.compose("logs", "--tail", "80", *names)
        raise
    finally:
        stop = ["sudo", "pkill", "-TERM", "-f", str(SAMPLER)]
        _ = subprocess.run(stop, check=False)
        _ = sampler.wait(timeout=60)
    if bench.faults:
        sys.exit(f"Failed, so not measured: {', '.join(bench.faults)}")


if __name__ == "__main__":
    main()
