# PROTOTYPE: DuckLake + Cube spike

Throwaway. Not production code. Keep it until client zero's real stack runs on
DuckLake; rerun `versions.py` whenever Cube's DuckDB driver changes version.

**Question:** Can Cube (v1.8.19, DuckDB 1.5.5 inside) read a DuckLake 1.0 lake
with a Postgres catalog that dlt and dbt write to, including pre-aggregation
builds into Cube Store, without the DuckDB single-writer lock getting in the way?

**Answer (2026-11-05): yes.** 20/20 checks pass with the lake on a local folder
and on an S3-compatible bucket, with Cube on a read-only catalog login. The
version checks pass too.

**Follow-up questions (same day):** do inlined rows and read-only logins work,
and can a locked-down DuckDB run agent-written SQL against the lake without
reaching anything else? Yes to both, with the setup in findings 10-14.
`lockdown.py` passes 15/15 on DuckDB 1.5.6 and 2.0, in both storage modes.

**Second follow-up (2026-11-05):** do dlt's `delete-insert` merge and
`insert-from-staging` replace work on DuckLake, so a changed order replaces all
its rows and a full copy never leaves a table empty? Yes, once dlt's
`supports_transactions` is turned on (finding 15). With dlt's defaults, a
one-table merge and every full copy delete and insert in separate commits.
`merge.py` passes 23/23 in both storage modes.

## Run

```sh
./run.sh                 # local folder; wipes data/, starts Postgres + S3 + Cube, runs checks.py
STORAGE=s3 ./run.sh      # same, with the lake in a local S3-compatible bucket (versitygw)
uv run --no-project --with duckdb==2.0.0 --with requests python versions.py   # after run.sh
uv run --no-project --with duckdb==2.0.0 --with requests python lockdown.py   # after run.sh; run.sh runs it on 1.5.6
.venv/bin/python merge.py   # after run.sh, which also runs it; needs only Postgres (and S3)
LOCAL_LAKE_PATH=x LAKE_DATA_PATH=x docker compose down -v                    # stop
```

Needs Docker and uv. A run takes about 90 seconds after images are pulled, 60 of them in `merge.py`.
State lives in `data/`, `cube/.cubestore/`, and the containers; all are wiped
on every run.

## What was checked

| # | Check | Result |
|---|---|---|
| 1 | dlt loads 150,000 orders; dbt builds a view and a table; Cube totals match DuckDB | Pass |
| 1 | A pre-aggregation with a `sum` measure builds in Cube Store and serves queries | Pass |
| 1 | Cube queries a dbt view and an ad hoc query outside the pre-aggregation | Pass |
| 2 | dlt commits while another writer holds an open transaction for 12 s | Pass, 1.2 s |
| 2 | Cube answers during the open write, sees committed rows, never uncommitted ones | Pass |
| 3 | After a new load and dbt run, a jobs-API build serves the new numbers | Pass, 0.5 s |
| 4 | `CHECKPOINT`, expire snapshots, clean up old files: 5 → 9 → 5 files | Pass |
| 4 | Catalog stays at format 1.0; Cube reads and rebuilds after maintenance | Pass |
| V | DuckDB 2.0 writes to the 1.0 lake; lake stays 1.0; Cube reads the rows | Pass |
| V | DuckDB 2.0 creates a new lake → format 1.1 → DuckDB 1.5 refuses to open it | Confirmed lockout |
| 5 | A 5-row insert is inlined in the catalog; no Parquet file is written | Pass |
| 5 | Cube (DuckDB 1.5.5) and a read-only login on DuckDB 1.5.6 read the inlined rows | Pass |
| 5 | A login without default privileges fails on the catalog tables DuckLake adds | Confirmed |
| 5 | The read-only login can't write, even when attached without `READ_ONLY` | Pass |
| 5 | `CHECKPOINT` moves inlined rows to Parquet; Cube still counts them | Pass |
| 6 | Locked-down DuckDB still reads the lake, twice in a row | Pass, 1.5.6 and 2.0 |
| 6 | It blocks server files, URLs, a path next to the lake, file writes, ATTACH, extension installs, saved secrets, and settings changes | Pass, 1.5.6 and 2.0 |
| 6 | No key or password shows in `duckdb_databases()`, `duckdb_secrets()`, or `duckdb_settings()` | Pass, 1.5.6 and 2.0 |
| 7 | `delete-insert` on orders with lines and refunds two levels deep: edits remove old lines and refunds, the newest of two copies wins, decimals stay exact | Pass |
| 7 | The same load twice changes nothing; a failed load stays pending and the next load finishes it | Pass |
| 7 | Nested merge: readers see only before or after, and a failure midway changes nothing | Pass, dlt defaults |
| 7 | One-table merge: readers saw 1,004 changed orders missing; a failure midway left 2 orders deleted | Fails with dlt defaults |
| 7 | One-table merge with `supports_transactions`: only before or after; a failure changes nothing | Pass |
| 7 | `insert-from-staging`: readers saw the table empty; a failure midway left it empty | Fails with dlt defaults |
| 7 | `insert-from-staging` with `supports_transactions`: each table old or new, a failure leaves it as it was | Pass |
| 7 | Tables in one load change one at a time: readers saw new rows beside an old capture row | Confirmed |
| 7 | A read with no rows empties the table | Confirmed |
| 7 | `truncate_staging_dataset` empties the staging copy after a successful load | Pass |

Cube attaches the lake with `READ_ONLY`, as the `reader` role, which can only
`SELECT`. Section 7 is `merge.py`; the others are `checks.py` and `lockdown.py`.
Section 6 stands in for the provisional lake with the main lake and
the `reader` login.

## Findings for production

1. **Pin DuckLake format 1.0 until Cube ships DuckDB 2.0.** Writes from DuckDB
   2.0 keep a 1.0 lake at 1.0, but a lake created by DuckDB 2.0 defaults to
   1.1, which Cube cannot open. Create lakes with DuckDB 1.5.x or pass
   `DUCKLAKE_VERSION '1.0'`, and never set automatic migration.
2. **The Python side is on DuckDB 1.5.x anyway.** dlt 1.31 breaks on DuckDB
   2.0; dlt 1.32 will not install beside it and resolves to 1.5.6.
3. **Cube's DuckDB driver swallows `initSql` errors.** A bad ATTACH logs an
   error and leaves Cube on an empty in-memory database. Production needs a
   readiness check that queries a known lake table.
4. **`initSql` runs only on Cube's default connection.** `ATTACH` is
   instance-wide, so pre-aggregation builds still see the lake, but `USE lake`
   would not carry over. Cube models use fully qualified names
   (`lake.marts.fct_orders`).
5. **Every tool must attach the lake as `lake`.** dbt writes the catalog name
   into its views.
6. **The data path must resolve the same way for every process.** For a local
   folder, mount it at the same absolute path in every container. A bucket URL
   avoids this.
7. **Dagster should trigger pre-aggregation builds through Cube's jobs API**
   (`POST /cubejs-api/v1/pre-aggregations/jobs`, needs the `jobs` API scope).
   The refresh key alone (`max(snapshot_id)`) did not rebuild on demand.
8. **Cube's `cache` option only works as a URL parameter.** Inside the query
   object it is accepted and ignored.
9. **Cleanup is three steps.** `CHECKPOINT` merges files but keeps the old
   ones; expiring snapshots and `ducklake_cleanup_old_files` delete them. The
   snapshot retention window is also how far back a bad dbt run can be undone.
10. **Read-only catalog logins need default privileges.** DuckLake creates an
    inlined-data table in the catalog for every lake table, eagerly, whenever
    dlt or dbt creates or rebuilds one, and every query reads it even when it
    is empty. `GRANT SELECT ON ALL TABLES` alone breaks at the next dbt run.
    Add `ALTER DEFAULT PRIVILEGES FOR ROLE <writer> IN SCHEMA <catalog schema>
    GRANT SELECT ON TABLES TO <reader>`. DuckDB hides the Postgres error behind
    "Attempting to fetch from an unsuccessful query result"; the Postgres log
    shows "permission denied for table ducklake_inlined_data_...".
11. **Inlining is on by default** for inserts of up to 10 rows. Cube's DuckDB
    1.5.5 reads inlined rows, and `CHECKPOINT` flushes them to Parquet.
12. **Lock DuckDB down after attaching:** load httpfs, create temporary
    secrets, attach, then set `allowed_directories`, turn off
    `enable_external_access`, and turn on `lock_configuration`. The attached
    lake keeps working, including new catalog queries.
13. **Leave `allow_persistent_secrets` on.** It can only change before the
    first secret, and with it off the Postgres catalog attach fails ("Unknown
    secret storage found: 'local_file'"). With external access off, saving a
    secret is blocked anyway.
14. **Put the catalog login in a DuckDB secret, not the ATTACH string.**
    `duckdb_databases()` shows the ATTACH string, password included, to any
    query. Secrets are shown redacted, and unredacting is off by default and
    locked.
15. **Turn on `supports_transactions` in dlt's DuckLake destination.** dlt
    1.32 runs a merge or replace job's SQL in one transaction only when that
    SQL holds `CREATE`, `ALTER`, or `DROP`, unless the destination declares
    `supports_transactions`, and DuckDB and DuckLake don't. A merge with nested
    tables creates a temporary table, so it was safe anyway. A one-table merge
    and every `insert-from-staging` replace run `DELETE` and `INSERT` as two
    commits. Readers then see rows missing or a table empty, and a failure
    between the two leaves them that way until the next load.
    `dlt.destinations.ducklake(credentials=..., supports_transactions=True)`
    fixes both; every check passes with it.
16. **Tables still change one at a time.** Each root table and its nested
    tables is one job and one transaction. In a load of two full copies,
    readers saw the new rows beside the old capture row, and a failed load left
    one table replaced and the other not. Models must wait for the whole load.
17. **A read with no rows empties the table.** `insert-from-staging` replaces
    a table with nothing, so the check against empty copies must run before
    the load.
18. **Empty the staging copy after each load.** By default dlt keeps the last
    load's rows in `<dataset>_staging` until the next load, which can be a week
    for a weekly pipe, and they can hold personal data. `truncate_staging_dataset
    = true` in `[load]` empties them once a load succeeds. A failed load keeps
    them, since finishing it needs them.
19. **`truncate-and-insert`, dlt's default replace, is never safe for readers.**
    It empties the table before loading, outside any transaction, so readers
    saw it empty in every run.
20. **Merges are fast enough.** Merging 1,006 changed orders with nested tables
    into 20,000 took 0.7 seconds on a local folder and about 1 second on the
    local S3 server.

## Not tested

- A real Hetzner bucket (the S3 checks used versitygw locally).
- A separate `provisional` lake with its own bucket-policy-scoped key (section 6
  uses the main lake as a stand-in, and versitygw has one key).
- Setting `allowed_directories` to an `s3://` path before httpfs loads (the
  DuckDB docs say it becomes a local path before 2.0; the spike only checks the
  right order).
- The 30-second query interrupt.
- Data sizes beyond 150,000 rows, memory limits, and dbt and Cube sharing a box.
- Backup and restore of the catalog and bucket.
- Merges at Shopify's real width (20 nested tables) and size, and two pipes
  writing the same table at once (Dagster's concurrency tags rule that out).
- Readers in the same DuckDB process as the writer, which DuckDB issue
  [#26781](https://github.com/duckdb/duckdb/issues/26781) says can see two
  versions of a table at once. Dipper's readers run in other processes.
