# 0102: Retry a run only where its job opts in

Date: 2026-12-23

## Status

Accepted. Extends [0012](0012-orchestrate-assets-with-dagster.md).

## Context

The Dagster instance launched every failed run again once, and no record said
why. Most jobs opted out by hand and some had not. A `dbt_build` with a failed
data test built everything again to fail the same way. A `lake_backup` that
died while it held the writer's fence was launched again, though it could not
start until a person released the hold.

## Decision

**A run is launched again only when its job says so.** The instance sets
`run_retries.max_retries: 0`, and a job opts in with a `dagster/max_retries`
tag. Two kinds do:

- **Loads**, through `kit.dagster.job_tags`: once, when the run crashes. A
  failed step has already used its own retries, so
  `dagster/retry_on_asset_or_op_failure: "false"` stops it there.
- **`dbt_docs`**: twice, because its release's run key is spent once the first
  run starts.

A definitions test in each package allows no other opt-in, so a new kind is a
deliberate choice. The transformations test names `dbt_docs`. The ingestion test
recognises a load by its `_load` job name, so a new source needs no edit there.

`lake_backup` and the jobs that delete data also carry
`dagster/max_retries: "0"`, because a deployment may keep an older
`dagster.yaml` of its own with retries on.

## Consequences

- A failed build, check, backup or maintenance run stays failed until its next
  schedule or sensor run, or until a person starts it.
- A run or backfill started from an asset runs in Dagster's own unnamed job,
  which cannot carry tags, so it is not launched again. Its steps still retry
  in place.
- `retry_on_asset_or_op_failure: false` on the instance was not enough: a run
  that crashes would still be launched again.
