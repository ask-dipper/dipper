"""Measure where the Dipper Connectors stack's memory goes, on made-up data.

    python3 scripts/memory/bench.py SCENARIO OUTPUT [--mode disk|bucket] [--variant NAME]

Run it from connectors/ on a Linux machine with Docker, cgroup v2 and sudo. It
writes samples.jsonl.gz (sampler.py) and marks.json (phases and runs) to OUTPUT;
report.py turns them into tables. Nothing here reads a real source."""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

from stack import Json, Stack

SMALL, DAILY, WEEKLY, HISTORY = "2026-01-02", "2026-01-04", "2026-01-06", "2026-01-08"
DAYS = {SMALL: 200, DAILY: 2000, WEEKLY: 10000}
HERE = Path(__file__).resolve().parent
IDLE = 180
PROJECT = {"analytics/dbt-scope": "project"}


class Bench:
    def __init__(self, stack: Stack, output: Path) -> None:
        self.stack, self.output = stack, output
        self.phases: list[Json] = []
        self.runs: dict[str, Json] = {}

    def save(self) -> None:
        for run in self.stack.runs() if self.stack.repositories else []:
            self.runs[str(run["runId"])] = self.runs.get(str(run["runId"]), {}) | run
        marks = {"phases": self.phases, "runs": list(self.runs.values())}
        (self.output / "marks.json").write_text(json.dumps(marks, indent=1))

    def phase(self, name: str, act: Callable[[], object]) -> None:
        began = time.time()
        print(f"== {name}", flush=True)
        try:
            act()
        finally:
            self.phases.append({"name": name, "start": began, "end": time.time()})
            self.save()
        print(f"   {time.time() - began:.0f} s", flush=True)

    def idle(self, name: str, seconds: float = IDLE) -> None:
        self.phase(name, lambda: time.sleep(seconds))

    def run(self, label: str, *jobs: tuple[str, dict[str, str], Json]) -> bool:
        """Run jobs together, and record them under ``label``."""
        done: list[Json] = []

        def act() -> None:
            ids: list[str] = []
            for job, tags, config in jobs:
                run = self.stack.launch(job, tags, config)
                self.runs[run] = {"runId": run, "label": label}
                ids.append(run)
            done.extend(self.stack.wait(*ids))
            for run in done:
                if run["status"] != "SUCCESS":
                    why = self.stack.failure(str(run["runId"]))
                    self.runs[str(run["runId"])]["failure"] = why
                    print(f"   {run['jobName']}: {run['status']} {why}", flush=True)

        self.phase(label, act)
        time.sleep(5)
        return all(run["status"] == "SUCCESS" for run in done)

    # -- jobs --------------------------------------------------------------------
    def orders(self, day: str) -> tuple[str, dict[str, str], Json]:
        return "shopify_orders_load", {"dagster/partition": day}, {}

    def pipe(self, name: str) -> tuple[str, dict[str, str], Json]:
        return f"pipe_{name}_load", {}, {}

    def build(self) -> tuple[str, dict[str, str], Json]:
        return "dbt_build", {}, {}

    def draft(self, job: str, op: str, name: str) -> tuple[str, dict[str, str], Json]:
        config = {"ref": self.stack.commit, "name": name}
        tags = {} if job == "source_check" else PROJECT
        return job, tags, {"ops": {op: {"config": config}}}

    def check(self) -> tuple[str, dict[str, str], Json]:
        return self.draft("dbt_check", "check_dbt_draft", "bench")

    def rules(self) -> tuple[str, dict[str, str], Json]:
        return self.draft("dbt_rules", "check_dbt_rules", "bench")

    def source_check(self) -> tuple[str, dict[str, str], Json]:
        return self.draft("source_check", "check_source_draft", "bench_10k")

    def compaction(self) -> tuple[str, dict[str, str], Json]:
        config = {"source": "shopify_orders"}
        return "lake_compaction", {}, {"ops": {"compact_source": {"config": config}}}

    def grow(self, first: int, last: int) -> None:
        with (HERE / "grow.py").open() as script:
            self.stack.compose(
                *"run --rm --no-deps -T --entrypoint python ingestion -".split(),
                *(str(first), str(last)),
                stdin=script,
            )


def baseline(bench: Bench) -> None:
    bench.phase("settle", bench.stack.settle)
    bench.idle("idle")
    for label, day in (("load_200", SMALL), ("load_2k", DAILY), ("load_10k", WEEKLY)):
        bench.run(label, bench.orders(day))
    bench.run("pipe_100k", bench.pipe("bench_100k"))
    bench.run("build_12k", bench.build())
    bench.phase("grow", lambda: bench.grow(1, 10))
    bench.run("build_120k", bench.build())
    bench.run("check_120k", bench.check())
    bench.run("rules", bench.rules())
    bench.run("source_check", bench.source_check())
    bench.idle("after_each")
    for turn in (1, 2):
        bench.run(
            f"five_build_{turn}",
            *(bench.orders(WEEKLY), bench.pipe("bench_100k"), bench.build()),
            *(bench.source_check(), bench.rules()),
        )
        bench.run(
            f"five_check_{turn}",
            *(bench.orders(WEEKLY), bench.pipe("bench_100k")),
            *(bench.pipe("bench_100k_b"), bench.check(), bench.rules()),
        )
    bench.run("lake_compaction", bench.compaction())
    bench.run("lake_maintenance", ("lake_maintenance", {}, {}))
    bench.run("dbt_docs", ("dbt_docs", {}, {}))
    bench.phase("settle_end", bench.stack.settle)
    bench.idle("after_load")


def single(bench: Bench) -> None:
    """The main runs alone, three times over: for comparing variants."""
    bench.phase("settle", bench.stack.settle)
    bench.idle("idle", 120)
    bench.run("warm_load", bench.orders(DAILY))
    bench.run("warm_build", bench.build())
    bench.run("load_10k", bench.orders(WEEKLY))
    for _ in range(3):
        bench.run("load_10k", bench.orders(WEEKLY))
        # A load prunes the orders the shop doesn't list, so copy them again.
        bench.phase("grow", lambda: bench.grow(1, 10))
        bench.run("pipe_300k", bench.pipe("bench_300k"))
        bench.run("build_120k", bench.build())
        bench.run("check_120k", bench.check())
    bench.phase("grow", lambda: bench.grow(10, 100))
    for _ in range(3):
        bench.run("build_1000k", bench.build())
    bench.run("check_1000k", bench.check())
    bench.idle("after_load", 120)


def scale_load(bench: Bench) -> None:
    bench.phase("settle", bench.stack.settle)
    for label, day in (
        *(("load_200", SMALL), ("load_2k", DAILY)),
        *(("load_10k", WEEKLY), ("load_40k", HISTORY)),
    ):
        bench.run(label, bench.orders(day))
    for name in ("10k", "100k", "300k", "1000k"):
        bench.run(f"pipe_{name}", bench.pipe(f"bench_{name}"))
    bench.run("pipe_1000k_again", bench.pipe("bench_1000k"))


def scale_build(bench: Bench) -> None:
    bench.phase("settle", bench.stack.settle)
    bench.run("load_10k", bench.orders(WEEKLY))
    before = 1
    for factor in (1, 3, 10, 30, 100, 300):
        if factor > 1:
            first, last = before, factor
            bench.phase(f"grow_{factor}", lambda a=first, b=last: bench.grow(a, b))
        before = factor
        if not bench.run(f"build_{factor * 10}k", bench.build()):
            break
    bench.run("load_10k_on_large", bench.orders(WEEKLY))
    bench.run("lake_compaction", bench.compaction())


IMPORTS = {
    "ingestion": (("dagster._cli.api", "analytics_ingestion.definitions"),),
    "transformations": (("dagster._cli.api", "analytics_transformations.definitions"),),
    "webserver": (("dagster_webserver.cli",), ("dagster._daemon.cli",)),
}
LIMITS = """import duckdb
db = duckdb.connect()
print(duckdb.__version__, db.sql("select current_setting('memory_limit'), "
    "current_setting('threads'), current_setting('temp_directory')").fetchall())"""


def attribute(bench: Bench) -> None:
    """What each service's Python imports hold, and DuckDB's own defaults."""
    found: list[str] = []
    for service, groups in IMPORTS.items():
        for modules in groups:
            args = "run --rm --no-deps -T --entrypoint python".split()
            with (HERE / "imports.py").open() as script:
                command = bench.stack.command(*args, service, "-", *modules)
                shown = subprocess.run(
                    command,
                    env=bench.stack.env,
                    stdin=script,
                    capture_output=True,
                    text=True,
                    check=False,
                )
            print(service, modules, shown.stdout, shown.stderr[-2000:], flush=True)
            found.append(shown.stdout.strip().rpartition("\n")[2])
    (bench.output / "imports.jsonl").write_text("\n".join(found) + "\n")
    for image in ("INGESTION_IMAGE", "TRANSFORMATIONS_IMAGE"):
        limits = "docker run --rm --memory 2g --cpus 2 --entrypoint python".split()
        subprocess.run([*limits, bench.stack.env[image], "-c", LIMITS], check=False)


def idle(bench: Bench) -> None:
    bench.phase("settle", bench.stack.settle)
    bench.idle("idle")


def five_large(bench: Bench) -> None:
    """As many runs as the defaults allow, on a million orders."""
    bench.phase("settle", bench.stack.settle)
    bench.run("load_10k", bench.orders(WEEKLY))
    bench.phase("grow", lambda: bench.grow(1, 100))
    for turn in (1, 2):
        bench.run(f"check_1000k_{turn}", bench.check())
        bench.run(
            f"five_large_{turn}",
            # An orders load would prune the copies while the others read them.
            *(bench.pipe("bench_1000k"), bench.pipe("bench_300k")),
            *(bench.build(), bench.check(), bench.rules()),
        )


def growth(bench: Bench, minutes: float, busy: bool) -> None:
    """Hold the stack for an hour: with small runs all the time, or with none."""
    bench.phase("settle", bench.stack.settle)
    bench.idle("idle", 300)
    until = time.time() + minutes * 60

    def work() -> None:
        while time.time() < until:
            if busy:
                ids = [bench.stack.launch("scaffold_check") for _ in range(2)]
                ids.append(bench.stack.launch(*bench.orders(SMALL)))
                bench.stack.wait(*ids)
            else:
                # What a screen that watches runs asks for, about as often.
                bench.stack.runs(25)
                time.sleep(5)

    bench.phase("growth", work)
    bench.phase("settle_end", bench.stack.settle)
    bench.idle("after_load", 600)


SCENARIOS: dict[str, Callable[[Bench], None]] = {
    "attribute": attribute,
    "baseline": baseline,
    "single": single,
    "idle": idle,
    "five_large": five_large,
    "scale_load": scale_load,
    "scale_build": scale_build,
    "growth_busy": lambda bench: growth(bench, 75, True),
    "growth_quiet": lambda bench: growth(bench, 75, False),
}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scenario", choices=sorted(SCENARIOS))
    parser.add_argument("output", type=Path)
    parser.add_argument("--mode", choices=("disk", "bucket"), default="disk")
    parser.add_argument("--client", choices=("busy", "sample"), default="busy")
    parser.add_argument("--variant", default="none")
    chosen = parser.parse_args()
    chosen.output.mkdir(parents=True, exist_ok=True)
    days = DAYS | ({HISTORY: 40000} if chosen.scenario == "scale_load" else {})
    work = Path(tempfile.mkdtemp()) / "work"
    work.mkdir()
    stack = Stack(work, chosen.mode, chosen.client, {"days": days})
    if chosen.variant != "none":
        from variants import VARIANTS

        VARIANTS[chosen.variant](stack)
    bench = Bench(stack, chosen.output)
    samples = str(chosen.output / "samples.jsonl.gz")
    slow = ["--processes", "10"] if chosen.scenario.startswith("growth") else []
    sampler = subprocess.Popen(
        ["sudo", sys.executable, str(HERE / "sampler.py"), samples, *slow]
    )
    try:
        stack.build()
        bench.phase("up", stack.up)
        SCENARIOS[chosen.scenario](bench)
    except BaseException:
        stack.compose("logs", "--tail", "80", "webserver", "daemon", "ingestion")
        raise
    finally:
        subprocess.run(
            ["sudo", "pkill", "-TERM", "-f", "memory/sampler.py"], check=False
        )
        sampler.wait(timeout=60)
        sh = ["sudo", "chown", str(os.getuid()), samples]
        subprocess.run(sh, check=False)
        subprocess.run(
            "sudo dmesg | grep -i 'killed process' || true", shell=True, check=False
        )


if __name__ == "__main__":
    main()
