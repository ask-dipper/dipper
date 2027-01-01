"""Raw asset paths shared by load definitions and jobs that act on their history.

Keep these independent of loaded definitions. A source or table can be
dropped only after its load has disappeared from the client configuration.
"""

from collections.abc import Sequence

from analytics_ingestion.kit.load_record import RawTable


def source_prefix(source: str) -> tuple[str, ...]:
    """A source's tables share a prefix, with a segment per named connection."""
    return ("raw", *source.split("."))


def table_path(source: str, table: str) -> tuple[str, ...]:
    return (*source_prefix(source), table)


def raw_table(path: Sequence[str]) -> RawTable | None:
    """The table whose raw asset has ``path``; None for any other asset."""
    if path[0] != "raw" or len(path) not in (3, 4):
        return None
    return RawTable(".".join(path[1:-1]), path[-1])
