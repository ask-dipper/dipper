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
ends in `COMPLETED_SUCCESS` with a successful raw load, request one full refresh of the
default project. A late retry needs the same evidence within the 30-day lookup.
Other outcomes, including legacy `COMPLETED`, still follow ordinary rules.
Use a separate run key from ordinary loads on that tick. Only another waiting full refresh
that the job would run can take its place. Go by when each load succeeded, not
Dagster's last update of its run: editing a tag moves that. A load with no
recorded success time follows ordinary rules. Defer events newer than the sensor's first read to the
next tick, so a repeated request key cannot cover a different set of loads.
If the developer turns off the setting while a refresh waits, that request
runs an ordinary build and no longer counts as a refresh.

Mark that run before it starts. Use dbt's full refresh flag for this build
only, dropping both of its spellings from every dbt job's environment, and skip the normal selection shortcuts. Leave each model's own
`full_refresh` override in force. A project that keeps unrecoverable rows
must protect them before opting in. Check the parsed project before writing.
Require explicit `meta: {history_rebuildable: true}` on incremental and custom
models unless a standard incremental has `full_refresh: false`. Don't trust
that exception with a custom incremental materialization or refresh macro, or
trust a table or view whose standard materialization the project overrides.

A failed check or model still fails the build. Count a refresh as written
only if every selected model that needs it succeeded without a failed or
skipped input, even through a view. With `on_error: continue`, dbt can build
a model from stale inputs. Plain tables, views and protected incremental
models can be repaired normally unless they feed a model that needs the
refresh. Assume custom materializations need it. Record the run's own ID so
only that run counts. Draft reuse still requires every relation.

Do not retry after cancellation or failure. An ordinary, published or manual
build must not silently take on the cost or replacement risk of a full refresh.
Only a new qualifying history event can request another one.

## Consequences

- A refresh can run behind an ordinary queued build. It costs more than
  an incremental run but does not run after every partition. Subsequent
  checks and builds can reuse a completed refresh under the usual rules.
  The refresh flag still affects the comparison when project code reads it.
- An incomplete refresh may leave reports missing older rows. Investigate the
  failure and verify older totals before deciding whether to load history again.
- Loading is separate from building. A successful refresh does not prove
  the source returned every day. Check the missing days and the reporting
  totals independently.
