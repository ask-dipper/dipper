# 0110: Build on DuckDB 2 and read the bucket directly

Date: 2026-12-26

## Status

Superseded by [0126](0126-run-loads-and-builds-on-one-duckdb-version.md).
Accepted under the owner's request of 2026-12-26 to make DuckLake builds on a
bucket faster. Supersedes
[0094](0094-reuse-ducklake-parquet-blocks-between-dbt-runs.md). Amends
[0095](0095-share-ducklake-blocks-between-loads-and-builds.md), whose cache now
serves loads alone, and
[0084](0084-store-ducklake-data-in-a-bucket.md), which had no timings against a
bucket with a delay.

## Context

Until 2.0, a DuckDB thread that reads a bucket waits for each request before it
does anything else. A run has two CPUs, so two threads, and most of a build on a
bucket was spent waiting. The read cache of 0094 saved those waits only for
files an earlier run had read. Every build replaces its tables, so it reads those
from the bucket whatever the cache holds.

DuckDB 2.0 reads Parquet ahead of the query, many requests at a time, without
more threads.

## Decision

- **dbt runs on DuckDB 2.0.** The transformations package pins 2.0.1. Its
  DuckLake extension keeps the lake's 1.0 catalog, and nothing passes
  `AUTOMATIC_MIGRATION`: Cube and loads still read it with DuckDB 1.5.
- **A build reads the bucket directly**, without `cache_httpfs`.
- **Models keep the SQL meaning of DuckDB 1.5.** The profile sets the old meaning
  of `~`, of `//` and `%` by zero, and of `x -> x + 1`. Otherwise a build and a
  query in Cube would answer the same expression differently. Drop them once
  Cube reads with DuckDB 2.
- **Loads stay on DuckDB 1.5.6 and keep the cache.** dlt 1.31 fails on DuckLake with
  DuckDB 2.0. dlt 1.33 works, but lays its load packages out differently, which
  the recovery of an interrupted load
  ([0099](0099-finish-interrupted-dlt-normalization.md)) must learn first.

## Consequences

- Loads and builds use different DuckDB versions on one lake. The
  [storage rehearsal](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/scripts/platform.d/lake-storage.sh) has each read
  what the other wrote. Do not migrate the catalog to DuckLake 1.1 until every
  reader has DuckDB 2.
- dbt writes the `local` target's DuckDB file in the 1.5 format, because removing a
  source opens that file from the ingestion image.
- A build no longer writes client data to the `working` volume. It fetches unchanged
  files again each time, which costs requests, and traffic where a provider
  charges for it. Cloudflare R2 charges for requests only.
- A build uses more memory: 1.5 GB at its peak instead of 1 GB in the test below.
  Wide joins that took 1.5.6 to the 2 GB limit still fit, at 1.9 GB.
- Two rare meanings have no setting: `2 * 3!` is now 12, not 720, and `x'41'` is now a
  blob, not text.

### Measurement

One made-up dbt project: 8 views, 12 tables and 42 tests over 15 million raw rows
(1.2 GB in 83 files), run in a container with a run's limits, 2 CPUs and 2 GB.
The bucket was a local stand-in that delays each answer. *Near* waits about 60 ms
before a read and 150 ms after a write, at 125 MB/s in all. *Far* waits 150 ms and
300 ms, at 60 MB/s. Neither was a real provider.

| Bucket | 1.5.6, empty cache | 1.5.6, warm cache | 2.0.1, no cache |
| --- | ---: | ---: | ---: |
| Near | 59 s | 37 s | 27 s |
| Far | 113 s | 62 s | 50 s |
| No delay | 16 s | not run | 12 s |

On the near bucket, 2.0.1 with a warm `cache_httpfs` took 31 s, longer than
without it.

## Alternatives considered

- **Build several models at once** (dbt `threads: 4`, and eight DuckDB threads).
  Took 22 s on 1.5.6 and 19 s for four models at once on 2.0.1. Rejected at 2 GB a run:
  four wide joins of four million rows ran out of memory at two models at once,
  on both versions, and pass one at a time.
- **More DuckDB threads on 1.5.6, one model at a time.** 36 s with eight, but the same
  joins ran out of memory with four.
- **Upgrade loads too.** Later, as above.
