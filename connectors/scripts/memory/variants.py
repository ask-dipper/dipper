"""Temporary changes to the measured stack, one per possible saving."""

from collections.abc import Callable

from stack import Stack

PYTHON = ("ingestion", "transformations", "webserver", "daemon")
PROFILE = "/opt/venv/lib/python3.12/site-packages/analytics_transformations/dbt"


def arenas(stack: Stack) -> None:
    """glibc keeps up to 8 heaps per CPU for threads; keep 2."""
    values = {"environment": {"MALLOC_ARENA_MAX": "2"}}
    stack.variant({name: values for name in PYTHON})


def dbt_limit(size: str) -> Callable[[Stack], None]:
    """Give dbt's DuckDB a memory limit; it otherwise takes 80% of the run's."""

    def change(stack: Stack) -> None:
        line = f'        memory_limit: "{size}"'
        after = "ducklake_retry_backoff: 1.05"
        stack.patch = (
            "USER root\n"
            f"RUN sed -i '/{after}/a \\{line}' {PROFILE}/profiles.yml"
            f" && grep -A1 '{after}' {PROFILE}/profiles.yml | grep memory_limit\n"
            "USER analytics"
        )

    return change


def both(stack: Stack) -> None:
    arenas(stack)
    dbt_limit("1GiB")(stack)


VARIANTS: dict[str, Callable[[Stack], None]] = {
    "arenas": arenas,
    "both": both,
    "dbt_1g": dbt_limit("1GiB"),
    "dbt_768m": dbt_limit("768MiB"),
}
