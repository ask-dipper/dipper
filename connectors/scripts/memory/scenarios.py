"""What the memory measurement runs. To measure something new, add one entry.

Sampling and the report need no entry: every container on the host is sampled,
so a new service, or a run a sensor starts, shows up by itself. An entry gives
work a size and a name to compare. ``test_memory_scenarios.py`` fails when
``contract.json`` gains a dbt or drop job that is neither run nor excused here."""

from dataclasses import dataclass, field

from values import Json

# Made-up Shopify orders by the UTC day they were updated on.
SMALL_DAY, LARGE_DAY = "2026-01-02", "2026-01-06"
DAYS = {SMALL_DAY: 200, LARGE_DAY: 10_000}
# Client pipes, each with this many made-up rows of about 400 bytes.
PIPES = {"bench_100k": 100_000, "bench_300k": 300_000}
# Stands for the commit of the made-up client, known only once it is written.
COMMIT = "<commit>"


@dataclass(frozen=True)
class Job:
    name: str
    tags: dict[str, str] = field(default_factory=dict)
    # The one op's name and its settings.
    op: str = ""
    config: Json = field(default_factory=dict)


@dataclass(frozen=True)
class Scenario:
    """Jobs started together. ``copies`` first makes every loaded order that
    many orders; the next orders load prunes the copies again."""

    name: str
    jobs: tuple[Job, ...]
    copies: int = 1
    # Whether a failed run is a result rather than a fault of the measurement.
    may_fail: bool = False


def _orders(day: str) -> Job:
    return Job("shopify_orders_load", {"dagster/partition": day})


def _draft(job: str, op: str, name: str) -> Job:
    # source_check takes no scope; the dbt jobs then check the whole project.
    tags = {} if job == "source_check" else {"analytics/dbt-scope": "project"}
    return Job(job, tags, op, {"ref": COMMIT, "name": name})


BUILD = Job("dbt_build")
CHECK = _draft("dbt_check", "check_dbt_draft", "bench")
RULES = _draft("dbt_rules", "check_dbt_rules", "bench")
SOURCE_CHECK = _draft("source_check", "check_source_draft", "bench_100k")

SCENARIOS = (
    Scenario("load", (_orders(LARGE_DAY),)),
    # Any source's load: a client pipe reads pages and stages them with dlt.
    Scenario("pipe", (Job("pipe_bench_300k_load"),)),
    Scenario("build", (BUILD,)),
    Scenario("check", (CHECK,)),
    Scenario("rules", (RULES,)),
    Scenario("source_check", (SOURCE_CHECK,)),
    Scenario("docs", (Job("dbt_docs"),)),
    Scenario(
        "compaction",
        (Job("lake_compaction", {}, "compact_source", {"source": "shopify_orders"}),),
    ),
    Scenario("maintenance", (Job("lake_maintenance"),)),
    # As many runs as the DuckLake default allows (max_concurrent_runs).
    Scenario(
        "five_runs",
        (_orders(LARGE_DAY), Job("pipe_bench_100k_load"), BUILD, CHECK, RULES),
    ),
    # 100,000 orders with 300,000 lines, then ten times that: past the point
    # where a build's sorts no longer fit in the 2 GiB of a run.
    Scenario("build_100k", (BUILD,), copies=10),
    Scenario("build_1000k", (BUILD,), copies=100, may_fail=True),
)

# What growth repeats: a small load and two checks that do nothing.
GROWTH = (_orders(SMALL_DAY), Job("scaffold_check"), Job("scaffold_check"))

# Jobs of contract.json with no scenario, and why.
EXCUSED = {
    "dbt_check_drop": "drops one schema; no rows pass through it",
    "dbt_history_trim_check": "a dbt_check of the project",
    "dbt_model_drop": "drops one relation; no rows pass through it",
    "function_results_load": "reads its file 500 rows at a time, as any load's page",
    "source_check_drop": "drops one schema; no rows pass through it",
    "source_drop": "drops schemas; no rows pass through it",
    "source_history_trim": "deletes inside DuckDB, under a load's memory limit",
    "source_table_drop": "drops one table; no rows pass through it",
    "source_table_empty": "counts the rows of one table",
}
