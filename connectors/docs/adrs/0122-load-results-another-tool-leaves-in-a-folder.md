# 0122: Load results another tool leaves in a folder

Date: 2027-01-01

## Status

Proposed. Extends [0042](0042-ship-a-contract-with-each-release.md),
[0101](0101-keep-a-role-tag-and-a-raw-data-tag-on-every-load.md) and
[0109](0109-leave-sending-data-out-to-dipper.md).

## Context

A tool that reads the warehouse, such as Dipper, can work something out from it
that SQL can't, such as a churn score for each customer. That result had no way
back: only this stack signs in to the warehouse to write, and every load reads
an outside system. So a score could be shown once, and never joined, tested or
used by a model.

The rows have to reach the load somehow. They often hold personal data, and a
table can have 200,000 rows.

## Decision

Add one startable load, `function_results_load`. A tool leaves a table as a file
in a folder mounted read-only at `ANALYTICS_FUNCTION_RESULTS`, and starts the job
with the `table` to replace and the `result`, an ID that names the file.

- The job replaces `raw_functions.<table>`. No source or pipe can be named
  `functions`, so nothing else writes there.
- It is a load (ADR 0101): `raw_look` reads it, and a dbt build follows it. Its
  runs take turns.
- The file gives each column's type. A column with another type than before, a
  row that doesn't fit and a result with no rows each fail the run before the
  table changes.
- The file is checked whole first, then read a row at a time. A failure never
  quotes a value.
- Whoever leaves a file deletes it. The job registers only where the folder is
  mounted.

## Alternatives

- **Rows in the run's settings.** Dagster keeps those in its run history and
  shows them, with no way to forget one customer.
- **Rows on a branch of the client repository,** as drafts are. Git keeps them too.
- **A warehouse sign-in for the other tool.** Two writers of raw data, and a
  second place that knows three warehouses.
- **A pipe that calls the other tool.** The tool would need an address and a key
  that run containers can reach, for a table that is ready before the run starts.

## Consequences

- The tool and this stack share a folder, so they run on one host or share a
  volume, as with the source settings folder.
- Only the latest result is kept. A dbt snapshot over the table keeps its history.
- A column left out of a later result stays in the table, empty.
- Deleting one of these tables has no job yet.
