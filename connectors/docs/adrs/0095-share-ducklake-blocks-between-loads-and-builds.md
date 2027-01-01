# 0095: Share DuckLake blocks between loads and builds

Date: 2026-12-14

## Status

Superseded by [0122](0122-serve-clients-through-warehouse-adapters.md).
Accepted. Extends
[0094](0094-reuse-ducklake-parquet-blocks-between-dbt-runs.md). Amended by
[0110](0110-build-on-duckdb-2-and-read-the-bucket-directly.md): builds no longer
use the cache.

## Context

A merge reads earlier rows to find the keys and children it must replace.
As data and delete files accumulate between nightly compactions, even a
small update can fetch hundreds of unchanged blocks. The previous load
or dbt build may already have read them. A cache per source or process
would duplicate those blocks and multiply the disk budget.

## Decision

Mount the stack's existing `working` volume in DuckLake ingestion runs.
Configure the same signed `cache_httpfs` extension on dlt bucket connections
as on dbt connections. Both use the identity from the credentials they
actually attached, the same immutable-file filter and one 8 GiB target
across identities. Neither caches the catalog or listings. Keep sending
writes to the bucket and fall back to direct reads if cache setup fails.

## Consequences

Loads and builds can reuse each other's reads, but can also evict each
other's blocks. Cold reads may request more bytes than uncached reads.
New files and writes still cost requests; this does not replace compaction
or change the merge, schedules or coverage. Stop both loaders and builds
before clearing the cache. The [storage rehearsal](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/scripts/platform.d/lake-storage.sh)
checks that a writer can delete from blocks warmed by dbt and that dbt
sees both deleted and newly inserted rows correctly.

## Local merge measurement

We ran the same synthetic series twice through the
[ingestion probe's destination](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/packages/ingestion/tests/lake_cache_probe.py)
with dlt 1.31.0, DuckDB 1.5.6 and the image's signed extensions, including
`cache_httpfs` 0.14.3. Each series started with a fresh PostgreSQL 17 catalog,
dlt state and prefix on the [rehearsal's rclone S3 service](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/deploy/compose/lake-rehearsal.yaml).
For direct reads we pointed the cache root at a missing parent directory to
exercise the normal fallback. The second run started with an empty cache.
Each load ran in a fresh Python process, with no compaction between loads.

- Seed a dlt `merge` resource with orders 0–4095 keyed by ID, revision 0
  and two nested items each. Label items by order, revision and position.
- In merge *n* (1–10), update the next 32 orders starting at ID `32 × (n − 1)`
  to revision *n*, replace both items with one new item and mark order
  `4096 − n` for `hard_delete` with no items.
- Count requests and response body bytes at a forwarding proxy in front of
  rclone, excluding final verification. Only GET and PUT occurred. PUTs
  returned no body. Cache size counts allocated file blocks after each load;
  direct reads used none.

| Load | Direct GETs | Cached GETs | PUTs each | Direct bytes read | Cached bytes read | Cache (KiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Seed | 5 | 2 | 4 | 411,094 | 395,697 | 400 |
| 1 | 11 | 4 | 6 | 195,817 | 462,511 | 876 |
| 2 | 17 | 6 | 6 | 200,824 | 10,838 | 924 |
| 3 | 21 | 6 | 6 | 204,704 | 11,853 | 972 |
| 4 | 25 | 6 | 6 | 208,016 | 12,467 | 1020 |
| 5 | 29 | 6 | 6 | 211,367 | 13,079 | 1068 |
| 6 | 33 | 6 | 6 | 214,692 | 13,644 | 1116 |
| 7 | 37 | 6 | 6 | 218,014 | 14,218 | 1164 |
| 8 | 41 | 6 | 6 | 221,323 | 14,775 | 1212 |
| 9 | 45 | 6 | 6 | 224,645 | 15,330 | 1260 |
| 10 | 49 | 6 | 6 | 227,875 | 15,814 | 1312 |
| Total | 313 | 60 | 64 | 2,538,371 | 980,226 | — |

The cache cut requests from 377 to 124 (67%) and bytes read by 61%.
The first merge read more than twice as many bytes with the cache, but
from merge 2 onward the cached run held at six GETs per load while direct
reads climbed to 49. This measures local object traffic, not elapsed time
or production freshness.

In a new process after each series, we compared every order ID and revision
and every joined item label against the same expected rows. Both returned
4,086 orders and 7,852 items, including 320 updated orders with only their
replacement items. All ten deleted orders were absent. Counting the item
table separately also ruled out orphaned items.

Peak end-of-load cache use was 1,312 KiB, far below the shared 8 GiB target.
This did not test eviction under pressure. The target is a free-space
threshold, not a hard quota. For recovery, stop loaders and builds and
clear only `ducklake-cache` on the private `working` volume. The next run
refills it. See [cache limits and recovery](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/deploy/compose/README.md#ducklake-read-cache).
