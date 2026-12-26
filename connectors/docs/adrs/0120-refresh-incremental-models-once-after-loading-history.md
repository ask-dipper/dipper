# 0120: Refresh incremental models once after loading history

Date: 2026-12-26

## Status

Proposed. Extends the closing build of [0064](0064-retry-ducklake-commits-and-build-once-per-history-load.md).

## Context

An incremental model can read only the last seven days. Loading orders from
a year ago changes its input, but running the model normally still omits the
orders. A queued ordinary build cannot guarantee they will appear. Replacing
every table after every load would be expensive and could erase observations
that no source can reproduce.

## Decision

Let a developer opt in with `dbt.full_refresh_after_history: true`. Keep
ordinary loads and the sensor's on/off setting unchanged. After a history load
ends with at least one successful raw load, request one full refresh of the
default project. The same applies to a successful late retry. Use a run key
separate from ordinary loads on that tick. Only another waiting full refresh
can take its place.

Mark that run before it starts. Use dbt's full refresh flag for this build
only and skip the normal selection shortcuts. Leave each model's own
`full_refresh` override in force. A project that keeps unrecoverable rows
must protect them before opting in.

Read the last completed marked build by end time, not by queue order. If
it failed or was canceled, the next build of the default project takes over.
Mark that attempt too. If it fails again, stop ordinary automatic builds
with a repair message until a person starts a successful build or a new
history request succeeds. A pinned revision cannot settle the request.
No job gains an automatic relaunch ([0102](0102-retry-a-run-only-where-its-job-opts-in.md)).

## Consequences

- A refresh can run behind an ordinary queued build. It costs more than
  an incremental run but does not run after every partition.
- Recovery needs Dagster's run records. Deleting them can lose the reminder.
  Keep them until the refresh succeeds. If no new build is due, a person can
  start the next one instead of waiting for a load.
- Loading is separate from building. A successful refresh does not prove
  the source returned every day. Check the missing days and the reporting
  totals independently.
