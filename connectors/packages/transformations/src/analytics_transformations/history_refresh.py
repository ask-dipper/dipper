"""Request a full refresh only for projects that opt in.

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
    HISTORY_REFRESH,
    HISTORY_WRITTEN,
)

# Dagster's own tag names are internal.
from dagster._core.storage.tags import PARENT_RUN_ID_TAG

from analytics_transformations.client_project import FULL_REFRESH, without_refresh
from analytics_transformations.dbt_runs import NodeResult
from analytics_transformations.dbt_state import descendants, manifest_nodes
from analytics_transformations.manifest_values import mapping

# These read all their inputs on every build, unless a project overrides them.
STANDARD = ("table", "view", "ephemeral")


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


def _needs_refresh(node: object, overridden: frozenset[str]) -> bool:
    """Plain tables and views read all their inputs on an ordinary build.
    Only the standard incremental materialization can promise to ignore
    the flag. Assume a custom materialization needs a refresh, including one
    that replaces a standard name (``_overridden``).
    """
    config = mapping(mapping(node).get("config", {}))
    kind = config.get("materialized")
    if kind in overridden:
        return True
    if kind == "incremental":
        return config.get("full_refresh") is not False
    return kind not in STANDARD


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
    overridden = _overridden(manifest)
    return not any(
        _needs_refresh(models.get(result.node, {}), overridden)
        for result in results
        if result.node in stale and result.node.startswith("model.")
    )


def _overridden(manifest: object) -> frozenset[str]:
    """The standard materializations a project or package replaces. Its macro
    can bypass dbt's own replacement and protection under a standard name."""
    found: set[str] = set()
    for key in mapping(mapping(manifest).get("macros", {})):
        _, package, name = key.split(".", 2)
        if package in {"dbt", "dbt_snowflake", "dbt_duckdb"}:
            continue
        if name == "should_full_refresh":
            found.add("incremental")
        found.update(
            kind
            for kind in (*STANDARD, "incremental")
            if name.startswith(f"materialization_{kind}_")
        )
    return frozenset(found)


def check_models(manifest: object) -> None:
    """Check the whole enabled project before any build, even with selectors."""
    overridden = _overridden(manifest)
    for key, node in manifest_nodes(manifest).items():
        if not key.startswith("model."):
            continue
        config = mapping(mapping(node).get("config", {}))
        if not _needs_refresh(node, overridden):
            continue
        if mapping(config.get("meta", {})).get("history_rebuildable") is not True:
            raise dg.Failure(
                f"Cannot refresh {key}. Protect standard incremental history with "
                "full_refresh: false. Only after verifying all rows can be recreated, "
                "set meta: {history_rebuildable: true} on that model. Otherwise "
                "leave full_refresh_after_history off."
            )


def startable(run: dg.DagsterRun, ref: object) -> bool:
    """Whether ``run`` may refresh history if it carries the request. The
    sensor asks too: a waiting run that will be refused covers no loads."""
    return (
        ref is None
        and not run.parent_run_id
        and PARENT_RUN_ID_TAG not in run.tags
        and bool(run.tags.get(AFTER_LOADS))
    )


def required(context: dg.OpExecutionContext, ref: str | None) -> bool:
    """An ordinary build never inherits a failed or canceled request."""
    run = context.run
    if not HISTORY_REFRESH.items() <= run.tags.items():
        return False
    if not startable(run, ref):
        raise dg.Failure(
            "Refreshing history requires a new history load on the default project."
        )
    if load(os.environ).dbt.full_refresh_after_history:
        return True
    # A queued request still covers ordinary loads if the setting was disabled.
    context.instance.add_run_tags(
        context.run_id, dict.fromkeys(HISTORY_REFRESH, "false")
    )
    return False


@contextmanager
def environment(
    context: dg.OpExecutionContext, ref: str | None
) -> Generator[Mapping[str, str]]:
    """Give only an opted-in default build the flag and record completed writes."""
    env = without_refresh(os.environ)
    if not required(context, ref):
        yield env
        return
    context.log.info("Refreshing incremental models after a history load.")
    try:
        yield {**env, FULL_REFRESH: "true"}
    except RefreshedWithErrors:
        context.instance.add_run_tags(context.run_id, {HISTORY_WRITTEN: context.run_id})
        raise
