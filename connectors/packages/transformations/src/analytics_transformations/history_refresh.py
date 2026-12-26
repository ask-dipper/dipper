"""Request and recover a full refresh only for projects that opt in.

A completed backfill is a different request from an ordinary success on
the same tick. A queued ordinary build may ignore all the historic rows.
"""

import os
from collections.abc import Iterable, Mapping
from datetime import datetime

import dagster as dg
from analytics_client_config import load
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    HISTORY_RECOVERY,
    HISTORY_REFRESH,
)

TERMINAL = [
    dg.DagsterRunStatus.CANCELED,
    dg.DagsterRunStatus.FAILURE,
    dg.DagsterRunStatus.SUCCESS,
]


def request_key(
    ended: Iterable[tuple[datetime, str]], late: Iterable[tuple[datetime, str]]
) -> str | None:
    """Identify the newest end or late retry independently of other loads.

    A resumed backfill can end again under the same ID. A late child keeps
    its run ID if the cursor stops just before it.
    """
    events = [(end, f"{key}:{end.isoformat()}") for end, key in ended]
    events.extend((at, f"run:{key}") for at, key in late)
    return max(events)[1] if events else None


def _failed_refresh(context: dg.OpExecutionContext) -> dg.DagsterRun | None:
    # The dbt project has one writer. A build created earlier can finish
    # later, so creation order and mutable tag timestamps cannot settle this.
    records = context.instance.get_run_records(
        filters=dg.RunsFilter(
            job_name=context.run.job_name, tags=HISTORY_REFRESH, statuses=TERMINAL
        ),
        order_by="end_time",
        limit=1,
    )
    if not records or records[0].dagster_run.status == dg.DagsterRunStatus.SUCCESS:
        return None
    return records[0].dagster_run


def required(context: dg.OpExecutionContext, ref: str | None) -> bool:
    """Use the current setting and the last finished refresh of the default project.

    This never starts another run. The next build can make one recovery
    attempt. After that a person must fix the problem and start a build.
    """
    tags = context.run.tags
    requested = HISTORY_REFRESH.items() <= tags.items()
    if ref is not None or not load(os.environ).dbt.full_refresh_after_history:
        if requested:
            raise dg.Failure(
                "Refreshing history requires the default project with "
                "dbt.full_refresh_after_history enabled."
            )
        return False
    if requested:
        return True
    failed = _failed_refresh(context)
    if failed is None:
        return False
    if AFTER_LOADS in tags and HISTORY_RECOVERY.items() <= failed.tags.items():
        raise dg.Failure(
            "History refresh failed twice. Fix the error and start a build "
            "of the default project to refresh the missing history."
        )
    context.instance.add_run_tags(
        context.run_id, {**HISTORY_REFRESH, **HISTORY_RECOVERY}
    )
    return True


def environment(context: dg.OpExecutionContext, ref: str | None) -> Mapping[str, str]:
    if not required(context, ref):
        return os.environ
    context.log.info("Refreshing incremental models after a history load.")
    return {**os.environ, "DBT_FULL_REFRESH": "true"}
