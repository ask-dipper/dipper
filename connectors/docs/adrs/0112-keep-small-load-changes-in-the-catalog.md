# 0112: Keep small load changes in the catalog until the nightly compaction

Date: 2026-12-26

## Status

Superseded by [0123](0123-serve-clients-through-warehouse-adapters.md).
Accepted by the owner on 2026-12-26. Extends
[0090](0090-batch-ducklake-expiry-vacuum-catalog-and-compact-sources.md), whose
nightly compaction writes these rows out.

## Context

A load that merges a few hundred rows writes many small files: one for each
staging table, and one for each older file it deletes rows from. A bucket takes
about 150 ms to accept each, one after another. DuckLake can keep a small change as rows in
its Postgres catalog instead ("data inlining"), by default up to 10 rows.

## Decision

A load keeps up to 1,000 inserted or deleted rows of a table in the catalog. The
nightly `lake_compaction` writes them to Parquet, as it already did for up to 10.

This holds for loads on a DuckLake, on disk or in a bucket. dbt keeps the default of 10:
it replaces its tables on every build, and each replaced inlined table is one more
table in Postgres until its snapshots expire
([0078](0078-keep-a-week-of-ducklake-history.md)). A MotherDuck lake keeps
MotherDuck's own limit.

## Consequences

- On a stand-in bucket, a merge that changed rows in many older files took about 4 s
  instead of 12 s, with 6 writes instead of about 45.
- Up to a day of small changes is in Postgres and not in the bucket. The lake already
  needs both to be read, and a lake backup copies both.
- Postgres holds more between compactions, most for a source that loads every few
  minutes. If that grows too large, compact more often before lowering the limit.
- Three sources merging at once, with a compaction between their loads, ended with
  exactly the expected rows, read by DuckDB 1.5.6 and 2.0.1.
