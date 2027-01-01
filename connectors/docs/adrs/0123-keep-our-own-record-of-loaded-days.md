# 0123: Keep our own record of loaded days

Date: 2027-01-01

## Status

Proposed. Amends
[0058](0058-sources-are-orchestrator-agnostic.md), which made Dagster's
partition status the record of what has loaded. Extends
[0061](0061-delete-data-through-named-jobs.md),
[0065](0065-trim-history-through-reviewed-named-jobs.md),
[0103](0103-confirm-an-emptied-source-table-through-a-reviewed-job.md) and
[0115](0115-adopt-copied-history-through-a-reviewed-job.md): each job also
writes or clears the new record.

## Context

Only Dagster knows which days each table has loaded. Dagster may be replaced,
and DBOS, the likely successor, keeps no such record. Without one, a move
would read every source's whole history again or trust a guess. The worst
mistake is a day recorded as loaded when it isn't: nothing would ever read it.

These are the places that write, clear or read Dagster's record:

| Where | Does | Needs to know |
| --- | --- | --- |
| `kit.partitioned` | writes a day per windowed table, and a read per snapshot | source, table, day, end of the read, end of its coverage |
| `source_history_adopt` | writes each copied day; skips days already there | days per table |
| `source_drop`, `source_table_drop` | clear a source or one table | source, table |
| `source_history_trim`, `source_table_empty` | delete rows, and cleared nothing | source, table, cutoff day |
| `kit.plan`, `kit.recovery` | find the last day, gaps and days read in part | days per table, end of each read |
| `kit.incremental` | resumes today's read | end of the read |
| `kit.partitioned_schedules` | finds the weekly audit's last day | days per table |
| Coverage, in `kit.partitioned` | holds a claim back to what other tables read | end of the read and of its coverage, snapshot reads |

Dipper reads Dagster's materializations too, for its history view.

## Decision

Keep the record in Postgres tables of our own, written by
`kit.load_record`, which imports no orchestrator. The tables are in the
schema `load_record` of the stack's `dagster` database, beside Dagster's
tables and never reading them. Backups already dump and restore that whole
database, so they cover it.

- `loaded_days` has a row for each day of each windowed table: source,
  connection, table, day, how far into the day the read got
  (`read_through`), the latest instant coverage may claim
  (`covers_through`), when it was recorded and by which run. A day is
  complete when `read_through` reaches its end in the reporting time zone.
- `snapshot_reads` has each snapshot table's last read, because coverage
  waits for it.
- `imports` says when an import last finished without a difference.

Doubt always leaves a day out, since reading it again is harmless:

- A load records its days after its rows are in the warehouse.
- A longer read replaces a shorter one, never the reverse.
- A read that resumed partway through a day counts only if the record
  already reaches the point it resumed from.
- A drop or trim clears the days before it deletes rows. Emptying a table
  clears its days, deletes the rows, then puts the days back: the source has
  just listed no rows, so those days are as loaded as they were.

Move in two releases. In the first, everything writes both records, Dagster's
still decides what loads, and `defs.load_history` imports the history and
compares the two. In the second, planning reads ours.

Only the toolkit's own process writes the record. A client pipe's code runs in
a child with an empty environment and no sockets
([0092](0092-restrict-system-calls-in-python-pipe-processes.md)), so it can't reach the
database or its password.

`pipelines.coverage` and its meaning don't change.

## Consequences

- A load fails if it can't write the record. It uses the Postgres that holds
  Dagster's storage, without which no run starts.
- Dagster can't forget single days, so it still lists days that a trim
  deleted. The import and the comparison leave out days before the source's
  retention cutoff.
- A person who wipes an asset in Dagster's UI must run the import again, which
  clears the same days here.
- When two loads of a day overlap, the record keeps the longer read while
  Dagster's last event may be the shorter one. The comparison looks at every
  read of such a day.

## Alternatives considered

- **Tables in the warehouse.** Rejected: loads to DuckDB, MotherDuck and
  Snowflake would each need their own code, and a schedule would open the
  warehouse on each tick to plan a read.
- **A Postgres database of its own.** Rejected: existing stacks would need it
  created by hand and added to each backup and restore.
- **One transaction for the rows and the record.** Not possible: a dlt load
  isn't one transaction, and the rows aren't in Postgres.
