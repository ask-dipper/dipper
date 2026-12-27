# 0119: Include selected snapshots in a refresh

Date: 2026-12-26

## Status

Proposed. Amends the table selection in
[0077](0077-pair-source-refreshes-with-described-audit-schedules.md) and
[0089](0089-let-a-table-say-which-scheduled-run-reads-it.md).

## Context

Some warehouses allow frequent reports of available stock and open
backorders. Waiting until the daily audit leaves orders and stock hours
apart. Running the whole audit each time would also read slow tables and
could exceed the warehouse's limits.

## Decision

A connection can opt in where the connector offers it. The connector's
`reads` rules may depend on the connection's parsed settings. Only a
snapshot explicitly assigned to the refresh joins an intraday read of
windowed tables. A snapshot that deletes missing keys cannot join it.

Take these snapshots once, with the current run. Never include them in a
separate repair, use them to find missing days or use their timestamps to
resume a window. The daily audit still reads them. A source with only
snapshots keeps its existing schedule.

## Consequences

No new job, cursor or schedule is needed. The schedule description names
the extra snapshots. A full report can make the refresh slower or fail it.
Changing which reports load does not relax the source's coverage checks:
a table left to the daily audit can still hold coverage back.
