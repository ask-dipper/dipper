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
can take its place. Defer events newer than the sensor's first read to the
next tick, so a repeated request key cannot cover a different set of loads.
If the developer turns off the setting while a refresh waits, that request
runs an ordinary build and no longer counts as a refresh.

Mark that run before it starts. Use dbt's full refresh flag for this build
only and skip the normal selection shortcuts. Leave each model's own
`full_refresh` override in force. A project that keeps unrecoverable rows
must protect them before opting in.

A failed check or model still fails the build. Count a refresh as written
only if every selected model that needs it succeeded without a failed or
skipped input, even through a view. With `on_error: continue`, dbt can build
a model from stale inputs. Plain tables, views and protected incremental
models can be repaired normally unless they feed a model that needs the
refresh. Assume custom materializations need it. Record the run's own ID so
only that run counts. Draft reuse still requires every relation.

If the latest marked build left history incomplete or was canceled,
the next build of the default project takes over. Also check for a request
canceled while that last build was running: it may have missed those rows.
Mark the recovery too. If it fails to refresh, stop ordinary automatic builds
with a repair message until a person starts a successful build or a new
history request succeeds. A pinned revision cannot settle the request.
No job gains an automatic relaunch ([0102](0102-retry-a-run-only-where-its-job-opts-in.md)).

## Consequences

- A refresh can run behind an ordinary queued build. It costs more than
  an incremental run but does not run after every partition. Subsequent
  checks and builds can reuse a completed refresh under the usual rules.
  The refresh flag still affects the comparison when project code reads it.
- Recovery needs Dagster's run records. Deleting them can lose the reminder.
  Keep them until the refresh succeeds. If no new build is due, a person can
  start the next one instead of waiting for a load.
- Loading is separate from building. A successful refresh does not prove
  the source returned every day. Check the missing days and the reporting
  totals independently.
