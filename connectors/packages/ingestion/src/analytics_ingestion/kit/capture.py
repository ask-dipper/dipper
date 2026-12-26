"""Destination evidence for retained snapshots, before reporting a load."""

from collections.abc import Sequence
from datetime import datetime

from dlt.common.destination.exceptions import DestinationTerminalException
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion.kit.tables import Table


class CaptureMismatch(ValueError):
    """A committed write needs inspection before a fresh package can mask it."""

    def __init__(self, table: Table, end: datetime, load_ids: Sequence[str]) -> None:
        packages = ", ".join(load_ids) or "unknown"
        super().__init__(
            f"{table.name}: cannot verify stored snapshot size or load at "
            f"{end.isoformat()} (load IDs: {packages}). The write committed. "
            "Inspect the capture and all rows from these loads, including other "
            "timestamps. Check for misplaced rows and repair the data before retrying."
        )


def verify_capture(
    pipeline: Pipeline,
    table: Table,
    capture: tuple[datetime, int],
    load_ids: Sequence[str],
) -> None:
    """The package and the stamp must identify exactly the same rows."""
    end, expected = capture
    if not load_ids or not table.snapshot_field or expected <= 0:
        raise CaptureMismatch(table, end, load_ids)
    named = pipeline.default_schema.naming.normalize_identifier
    with pipeline.sql_client() as client:
        relation = client.make_qualified_table_name(named(table.name))
        stamp = client.escape_column_name(named(table.snapshot_field))
        loaded = client.escape_column_name("_dlt_load_id")
        params = ", ".join("%s" for _ in load_ids)
        package = f"{loaded} in ({params})"
        try:
            rows = client.execute_sql(
                "select count(*), "
                f"count(case when {stamp} = %s and {package} then 1 end) "
                f"from {relation} where {stamp} = %s or {package}",
                end,
                *load_ids,
                end,
                *load_ids,
            )
        except DestinationTerminalException as error:
            # Missing relations and invalid column references are terminal.
            # Leave transient database and transport errors retryable.
            raise CaptureMismatch(table, end, load_ids) from error
        if not rows or tuple(rows[0]) != (expected, expected):
            raise CaptureMismatch(table, end, load_ids)
