# 0105: Keep a MotherDuck lake as the brand's own

Date: 2026-12-25

## Status

Superseded by [0122](0122-serve-clients-through-warehouse-adapters.md).
Accepted by the owner's request of 2026-12-25 to support MotherDuck alongside
DuckLake and Snowflake. Amends
[0096](0096-add-motherduck-as-a-serving-warehouse.md), which left snapshot
retention open and kept the lake's jobs and settings to `ducklake`. Extends
[0078](0078-keep-a-week-of-ducklake-history.md),
[0090](0090-batch-ducklake-expiry-vacuum-catalog-and-compact-sources.md) and
[0065](0065-trim-history-through-reviewed-named-jobs.md) to `motherduck`.

## Context

MotherDuck's documentation, read on 2026-12-25, answers 0096's question:

- A DuckLake database it hosts
  [keeps every snapshot](https://motherduck.com/docs/concepts/database-and-storage/storage-lifecycle/)
  unless told otherwise, and the bytes only old snapshots read are billed.
- MotherDuck
  [runs no automatic maintenance](https://motherduck.com/docs/concepts/database-and-storage/ducklake/)
  on DuckLake databases. The owner runs DuckLake's own functions, by the
  database's name. One cookbook page says that hosted lakes maintain
  themselves; the product pages say this is only planned.

Every load and dbt build adds snapshots and small files. Left alone, a
MotherDuck client's bill grows with each run and its reads slow down, which is
what 0078 and 0090 prevent on the brand's own lake.

## Decision

- **`ducklake.time_travel_days` applies to `motherduck` too**, with the same
  default of 7. Snowflake still refuses the `ducklake` block.
- **`lake_maintenance` and `lake_compaction` run on a MotherDuck client** on the
  same schedules, tags and settle period. They name the MotherDuck database
  where they name `lake` on the brand's own.
- **Two steps stay with the brand's own catalog**: the Postgres vacuum, and the
  flush that turns off DuckLake's commit retry, which works around a fault of a
  Postgres catalog. MotherDuck commits for its clients.
- **`lake_backup` and `lake-cutover` stay with `ducklake`.** They copy files
  and a catalog that MotherDuck holds.
- **A history trim runs on MotherDuck.** It counts, deletes and writes its
  receipt in one transaction, so a statement MotherDuck refuses leaves the data
  as it was. The cutoff that a receipt records is then enforced there as well.

## Consequences

- A MotherDuck client pays for a week of history, not for all of it.
- MotherDuck keeps a deleted file for its own failsafe period after the job.
- If MotherDuck starts maintaining these lakes, the jobs find little to do. A
  later record can then remove them there.
- The jobs' statements run offline against a local DuckLake under another name.
  Running them on MotherDuck needs a token, and is part of the live check that
  Dipper drives (`pnpm e2e --motherduck` in its folder). It has not run yet.

## Alternatives considered

- **Set MotherDuck's `SNAPSHOT_RETENTION_DAYS` on the database.** Rejected: it
  says how long to keep history, but files are still freed only by a cleanup
  that someone runs, and the setting would live outside `client.yaml`.
- **Wait for MotherDuck's own maintenance.** Rejected: it has no date.
