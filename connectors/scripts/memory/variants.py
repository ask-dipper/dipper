"""Temporary changes to the measured stack, one per possible saving."""

from collections.abc import Callable

from stack import Stack

PYTHON = ("ingestion", "transformations", "webserver", "daemon")


def environment(services: tuple[str, ...], **values: str) -> Callable[[Stack], None]:
    """Set environment values on services; the code locations pass theirs to runs."""

    def change(stack: Stack) -> None:
        stack.variant({name: {"environment": values} for name in services})

    return change


VARIANTS: dict[str, Callable[[Stack], None]] = {
    "arenas": environment(PYTHON, MALLOC_ARENA_MAX="2"),
}
