"""Where an incremental refresh reads on from (``kit.partitioned``).

A partition's first read starts at the beginning of that day. Every later one
reads the windowed tables from ``OVERLAP`` before the earliest end of that
day's last read, named in the ``READ_FROM`` run tag. Daily snapshots run on the
companion daily audit schedule (ADR 0077).
"""

from collections.abc import Iterable, Mapping
from datetime import UTC, datetime, timedelta

import dagster as dg
from dagster._core.storage.tags import (
    BACKFILL_ID_TAG,
    PARENT_RUN_ID_TAG,
    RUN_KEY_TAG,
    SCHEDULE_NAME_TAG,
    SCHEDULED_EXECUTION_TIME_TAG,
)

# How far before the last read's end an incremental refresh reads again, for
# changes the source indexed late.
OVERLAP = timedelta(minutes=5)
# SQLite caps bound variables at 999 per query; batch storage_id lookups below it.
_STORAGE_ID_CHUNK = 500


def live_refresh(tags: Mapping[str, str]) -> bool:
    """Exclude repair, backfill and manual runs, including re-executions
    that inherited a scheduled run's tags."""
    return (
        tags.get(SCHEDULE_NAME_TAG, "").endswith("_refresh_schedule")
        and bool(tags.get(SCHEDULED_EXECUTION_TIME_TAG))
        and BACKFILL_ID_TAG not in tags
        and PARENT_RUN_ID_TAG not in tags
        and not tags.get(RUN_KEY_TAG, "").endswith(":repair")
    )


def retry_from(window: tuple[datetime, datetime], first: datetime) -> datetime | None:
    """Optional covering range for a refused live read. The consumer sets
    both limits: never before history starts, never more than 24 hours."""
    start, end = window
    hour = timedelta(hours=1)
    earlier = start - hour if end - start <= hour else end - timedelta(days=1)
    allowed = max(earlier, first.astimezone(UTC))
    return allowed if allowed < start else None


def read_on_from(
    instance: dg.DagsterInstance,
    windowed: Iterable[dg.AssetKey],
    day: tuple[str, datetime],
) -> datetime | None:
    """Where an incremental refresh reads ``day`` (its partition key and
    start) from: ``OVERLAP`` before the earliest end of each ``windowed``
    table's last read of it, or None when any table has no read of it."""
    today, began = day
    ends: list[datetime] = []
    for key in windowed:
        scope = dg.AssetRecordsFilter(asset_key=key, asset_partitions=[today])
        found = last_read(instance, scope)
        if found is None:
            return None
        ends.append(found)
    if not ends:
        return None
    return max(began, min(ends) - OVERLAP)


def last_read(
    instance: dg.DagsterInstance, scope: dg.AssetRecordsFilter
) -> datetime | None:
    """The end of the window the latest materialization in ``scope`` read."""
    records = instance.fetch_materializations(scope, limit=1).records
    if not records:
        return None
    found = records[0].asset_materialization
    if found is None:
        return None
    return datetime.fromisoformat(str(found.metadata["window_end"].value))


def latest_reads(
    instance: dg.DagsterInstance,
    key: dg.AssetKey,
    partitions: Iterable[str],
) -> dict[str, datetime]:
    """Latest ``window_end`` recorded for each materialized partition."""
    wanted = set(partitions)
    if not wanted:
        return {}
    storage_ids = list(
        instance.get_latest_storage_id_by_partition(
            key, dg.DagsterEventType.ASSET_MATERIALIZATION, partitions=wanted
        ).values()
    )
    reads: dict[str, datetime] = {}
    for at in range(0, len(storage_ids), _STORAGE_ID_CHUNK):
        batch = storage_ids[at : at + _STORAGE_ID_CHUNK]
        records = instance.fetch_materializations(
            dg.AssetRecordsFilter(asset_key=key, storage_ids=batch),
            limit=len(batch),
        ).records
        for rec in records:
            mat = rec.asset_materialization
            if (
                rec.partition_key is not None
                and mat is not None
                and "window_end" in mat.metadata
            ):
                reads[rec.partition_key] = datetime.fromisoformat(
                    str(mat.metadata["window_end"].value)
                )
    return reads


def complete_days(
    instance: dg.DagsterInstance,
    daily: dg.DailyPartitionsDefinition,
    key: dg.AssetKey,
    days: Iterable[str],
) -> set[str]:
    """The subset of ``days`` whose latest read reached that day's partition end."""
    return {
        day
        for day, read in latest_reads(instance, key, days).items()
        if read >= daily.time_window_for_partition_key(day).end.astimezone(UTC)
    }


def latest_claim(
    instance: dg.DagsterInstance, key: dg.AssetKey, day: str
) -> datetime | None:
    """Coverage ceiling on ``key``'s latest materialization of ``day``:
    ``coverage_end`` when present (``None`` if empty), else ``window_end``."""
    scope = dg.AssetRecordsFilter(asset_key=key, asset_partitions=[day])
    records = instance.fetch_materializations(scope, limit=1).records
    found = records[0].asset_materialization if records else None
    if found is None:
        return None
    if "coverage_end" in found.metadata:
        raw = str(found.metadata["coverage_end"].value)
        return None if not raw else datetime.fromisoformat(raw)
    if "window_end" not in found.metadata:
        return None
    return datetime.fromisoformat(str(found.metadata["window_end"].value))


def held_back_snapshots(
    instance: dg.DagsterInstance,
    snapshots: Iterable[dg.AssetKey],
    claim: datetime | None,
) -> datetime | None:
    """``claim``, no later than the start of each snapshot table's last read;
    None while one has never been read."""
    if claim is None:
        return None
    for key in snapshots:
        event = instance.get_latest_materialization_event(key)
        found = None if event is None else event.asset_materialization
        if found is None:
            return None
        read = datetime.fromisoformat(str(found.metadata["window_end"].value))
        claim = min(claim, read)
    return claim


def held_back_windowed(
    instance: dg.DagsterInstance,
    loading: Mapping[dg.AssetKey, bool],
    day: str,
    claim: datetime | None,
) -> datetime | None:
    """Cap ``claim`` at every unselected windowed table's latest read for ``day``."""
    if claim is None:
        return None
    for key, loads in loading.items():
        if loads:
            continue
        read = latest_claim(instance, key, day)
        if read is None:
            return None
        claim = min(claim, read)
    return claim
