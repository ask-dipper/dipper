"""Request and recover a full refresh only for projects that opt in.

A completed backfill is a different request from an ordinary success on
the same tick. A queued ordinary build may ignore all the historic rows.
"""

import os
from collections.abc import Generator, Iterable, Mapping, Sequence
from contextlib import contextmanager
from datetime import datetime

import dagster as dg
from analytics_client_config import load
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    HISTORY_RECOVERY,
    HISTORY_REFRESH,
    HISTORY_WRITTEN,
)

from analytics_transformations.dbt_runs import NodeResult
from analytics_transformations.dbt_state import descendants, manifest_nodes
from analytics_transformations.manifest_values import mapping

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


class RefreshedWithErrors(dg.Failure):
    """The build failed, but an ordinary build can finish the remaining work."""


def _needs_refresh(node: object) -> bool:
    """Plain tables and views read all their inputs on an ordinary build.
    Only the standard incremental materialization can promise to ignore
    the flag. Assume a custom materialization needs a refresh.
    """
    config = mapping(mapping(node).get("config", {}))
    kind = config.get("materialized")
    if kind == "incremental":
        return config.get("full_refresh") is not False
    return kind not in ("table", "view", "ephemeral")


def refreshed(manifest: object, results: Sequence[NodeResult]) -> bool:
    """Did a failed build finish the work only a full refresh can do?

    dbt lists selected nodes, including skips, but not excluded models.
    With on_error: continue even a successful model can have read a stale
    table. Follow all dependencies before checking the selected models.
    Without results from the failed invocation, assume it is incomplete.
    """
    # A failed microbatch can be the only error in a build.
    errors = ("error", "fail", "partial success")
    if not any(result.status in errors for result in results):
        return False
    missing = (result.node for result in results if result.status != "success")
    stale = descendants(manifest, missing)
    models = manifest_nodes(manifest)
    return not any(
        _needs_refresh(models.get(result.node, {}))
        for result in results
        if result.node in stale and result.node.startswith("model.")
    )


def _written(record: dg.RunRecord) -> bool:
    run = record.dagster_run
    # Re-execution can inherit tags. A receipt names only its own run.
    return (
        run.status == dg.DagsterRunStatus.SUCCESS
        or run.tags.get(HISTORY_WRITTEN) == run.run_id
    )


def _failed_refresh(context: dg.OpExecutionContext) -> dg.DagsterRun | None:
    # The project has one writer, but a later request can be canceled in
    # the queue while that writer is already reading. End order alone
    # would let an earlier build hide that cancellation.
    records = context.instance.get_run_records(
        filters=dg.RunsFilter(
            job_name=context.run.job_name, tags=HISTORY_REFRESH, statuses=TERMINAL
        ),
        order_by="end_time",
        limit=2,
    )
    if not records:
        return None
    latest = records[0]
    if not _written(latest):
        return latest.dagster_run
    if len(records) == 2 and not _written(records[1]):
        previous = records[1]
        # Some stores round creation timestamps to seconds. Require
        # evidence the refresh started after the cancellation instead.
        failed_at = previous.end_time or previous.create_timestamp.timestamp()
        if latest.start_time is None or failed_at > latest.start_time:
            return previous.dagster_run
    return None


def required(context: dg.OpExecutionContext, ref: str | None) -> bool:
    """Recover once on the next default build, never by launching another run."""
    tags = context.run.tags
    requested = HISTORY_REFRESH.items() <= tags.items()
    if ref is not None or not load(os.environ).dbt.full_refresh_after_history:
        if requested:
            # A queued request still covers ordinary loads. If the developer
            # turned refresh off, build them without claiming a refresh.
            context.instance.add_run_tags(
                context.run_id, dict.fromkeys(HISTORY_REFRESH, "false")
            )
            if ref is not None:
                raise dg.Failure("Refreshing history requires the default project.")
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


@contextmanager
def environment(
    context: dg.OpExecutionContext, ref: str | None
) -> Generator[Mapping[str, str]]:
    """Give only an opted-in default build the flag and record completed writes."""
    if not required(context, ref):
        yield {k: v for k, v in os.environ.items() if k != "DBT_FULL_REFRESH"}
        return
    context.log.info("Refreshing incremental models after a history load.")
    try:
        yield {**os.environ, "DBT_FULL_REFRESH": "true"}
    except RefreshedWithErrors:
        context.instance.add_run_tags(context.run_id, {HISTORY_WRITTEN: context.run_id})
        raise
