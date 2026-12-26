# 0116: Group overlapping scheduled loads before building

Date: 2026-12-26

## Status

Accepted by the owner on 2026-12-26, choosing a wait of up to five minutes
for overlapping scheduled loads. Amends the timing in
[0044](0044-build-a-clients-dbt-project-after-its-loads.md).

## Context

Orders and refunds can load together ([0057](0057-run-loads-of-different-sources-together-where-the-warehouse-allows.md)).
If orders finish one minute earlier, dbt can start building the sales models,
then build them again when refunds finish. A build still waiting in the queue
already covers both. A build that has started might have read the old refunds.

## Decision

At each minute's check, allow scheduled raw loads that overlap to share one
build. Wait only for a load already running at the first success, and only if
it had started less than five minutes before that success. A long-running
load must not make every later group wait. Use the actual run times, not the
scheduled times or when someone last edited the tags.

Keep the old cursor while waiting. Ask for a build as soon as the other loads
finish or fail. Allow at most five minutes from the first success, reserving a
minute plus ten seconds for Dagster to wake the sensor. A later success
never restarts that clock. If the schedule or times are unknown, build as
before.

Manual builds and loads started or retried by hand do not wait. A history load still asks
for one build when it ends ([0064](0064-retry-ducklake-commits-and-build-once-per-history-load.md)).

## Consequences

- A fast source may appear in reports a few minutes later. Sensor outages and
  queue delays can still postpone a build. No slot is occupied while waiting.
- A failed sibling cannot erase a success. A load still running at the deadline
  asks for another build when it succeeds. A restart needs no new saved state.
- Each check reads the running jobs too. The benefit is greatest when builds
  start promptly. A busy queue already combines work, so fewer requests need
  not mean fewer builds.
