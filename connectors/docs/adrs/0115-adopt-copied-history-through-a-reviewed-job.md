# 0115: Adopt copied history through a reviewed job

Date: 2026-12-26

## Status

Proposed. Follows [0058](0058-sources-are-orchestrator-agnostic.md)
and [0065](0065-trim-history-through-reviewed-named-jobs.md). Amended by
[0125](0125-remove-the-history-trim.md), which removes the retention check.

## Context

A client that moves to Dipper Connectors from another pipeline often already holds
years of raw data. Reading it all again can take days, costs API quota, and is
impossible where the vendor no longer serves the older days. A warehouse can copy
the tables in minutes.

A load can merge into copied tables: it needs the declared columns, dlt's own
columns and one row per key. But which days are loaded is recorded in Dagster, not
in the warehouse, so a copied table looks as if it never loaded. Its first load
refuses and asks for a history load.

Working out the loaded days from the rows would be automatic, but wrong. A day
without rows may be quiet or missing, and the last day is often read only in part.
Only a person who knows the old pipeline can say which days it read in full.

## Decision

`source_history_adopt` previews and records the days a person says a copy holds in
full. It takes a source, its tables that load by day, the first and last day and
any days to leave out. It takes no SQL or relation names, and changes no row.

- It refuses unless every chosen table is in the source's own raw dataset with its
  declared columns and compatible types, dlt's columns, one row per key and
  distinct dlt row IDs. Each nested row must name a parent under the same root.
  For a declared table, a load must be able to omit an extra column or leave a
  nullable one empty: neither may be `NOT NULL`.
- The last day must have ended, and no day may come before the source's
  `history_start`. A preview lists the days in which a table has no row, the
  nested tables the copy lacks and any columns or days it could not check,
  for the person to judge.
- The same retention check as a load's refuses a pending trim or settings that
  disagree with an applied cutoff. A copy with rows older than the applied
  cutoff is refused too. The job never deletes them.
- An apply names a successful preview of the same settings, at most 15 minutes
  old. It checks the tables again and refuses if the row counts, empty days,
  absent tables or unchecked parts changed. Both runs hold the source's
  exclusive resource.
- Each day is recorded as read to its end, marked `adopted`. A day a load already
  recorded keeps its own record, so an interrupted apply can run again.

Copying the tables is the person's own step, outside Dipper Connectors.

## Consequences

- The next load goes on from the last adopted day, and its look-back reads the days
  before it again. A day left out is a gap, treated as any other: scheduled
  refreshes fill it, and a load started by hand refuses until it is loaded if it is
  too old to catch up.
- A wrong claim hides missing data: nothing reads an adopted day again unless a
  person loads it. A few rows can hide an incomplete day. Check the old
  pipeline's run records and compare table counts and keys before applying.
- A snapshot table needs no adoption, since its next load reads it in full.
- Published coverage follows the first load after adoption, as after any other.
