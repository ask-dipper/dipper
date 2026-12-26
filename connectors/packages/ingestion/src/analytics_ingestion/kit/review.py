"""Read the preview a person reviewed before a job acts on what it counted
(ADR 0065, ADR 0103, ADR 0110)."""

from collections.abc import Mapping
from datetime import UTC, datetime

import dagster as dg

from analytics_ingestion.kit.parse import json_object

PREVIEW_SECONDS = 15 * 60


def successful_run(
    instance: dg.DagsterInstance, run_id: str | None, job: str
) -> dg.DagsterRun:
    """Run ``run_id``, refused unless it is a successful run of ``job``."""
    found = instance.get_run_by_id(run_id) if run_id else None
    if (
        found is None
        or found.job_name != job
        or found.status != dg.DagsterRunStatus.SUCCESS
    ):
        raise ValueError(f"Use a successful {job} run as the preview")
    return found


def reviewed_output(
    instance: dg.DagsterInstance, preview: dg.DagsterRun, op: str
) -> Mapping[str, dg.MetadataValue]:
    """What ``preview``'s ``op`` reported, refused once it is out of date."""
    for entry in instance.all_logs(preview.run_id, dg.DagsterEventType.STEP_OUTPUT):
        event = entry.dagster_event
        if event is None or event.step_key != op:
            continue
        if datetime.now(UTC).timestamp() - entry.timestamp > PREVIEW_SECONDS:
            raise ValueError("The preview is older than 15 minutes; preview it again")
        return event.step_output_data.metadata
    raise ValueError("The preview did not report what it reviewed")


def reviewed_rows(metadata: Mapping[str, dg.MetadataValue]) -> dict[str, int]:
    """The row counts, by table, a preview reported as ``rows``."""
    rows = metadata.get("rows")
    values = json_object(rows.value) if isinstance(rows, dg.JsonMetadataValue) else None
    if values is None:
        raise ValueError("The preview did not report counts by table")
    checked: dict[str, int] = {}
    for key, value in values.items():
        if not isinstance(value, int) or isinstance(value, bool) or value < 0:
            raise ValueError("The preview contains invalid row counts")
        checked[key] = value
    return checked


def row_metadata(counts: Mapping[str, int]) -> dict[str, dg.IntMetadataValue]:
    """``counts`` as one number a table, for a reader that shows no JSON."""
    return {
        f"removed:{name}": dg.MetadataValue.int(count) for name, count in counts.items()
    }
