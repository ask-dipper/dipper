# 0087: Relocate DuckLake files under a writer hold

Date: 2026-12-06

## Status

Superseded by [0122](0122-serve-clients-through-warehouse-adapters.md).
Accepted for ask-dipper/pipelines#295. The developer's preparation jobs are
removed by the [addendum of 2026-12-25](#addendum-2026-12-25).

## Context

Existing disk lakes have retained snapshots in a PostgreSQL catalog. A direct
file copy can miss concurrent writes or lose access to historical deletion
files. A disk copy becomes stale as soon as a writer commits on the bucket.

## Decision

Keep the catalog database. Pre-copy all referenced immutable files, pause
launches, fence the standard writer and verify the final inventory under that
hold. Change the global data path and clear the previous root's expiration
queue in a transaction. Persist the operation ID and stage for host retries.
The deployment host prepares the copy, activates the new location and restores
launches after checking the readers and writer. Use the current catalog and the same verification for rollback.

## Consequences

Verification and query time contribute to the final maintenance window.
Relocation supports relative catalog entries and dedicated storage roots.
Retaining the old volume makes rollback cheaper. Rollback after bucket writes
also needs space for any new retained files. See the [runbook](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/docs/lake-move.md).

## Addendum: 2026-12-25

The owner decided to keep one way to move a lake, the host's `lake-cutover`. Two
jobs, `lake_move` and `lake_rollback`, let a developer prepare the copy from
Dagster or Dipper first. `lake-cutover` always did the same preparation itself,
while the lake was still live, and only the host could finish the move, so the
jobs saved no step. They are removed, with the `ducklake_relocation` section of
`contract.json` that listed them.
