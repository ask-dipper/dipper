# 0123: Serve clients through warehouse adapters, with Snowflake first

Date: 2027-01-01

## Status

Accepted by the owner on 2027-01-01, who asked to remove DuckLake and
MotherDuck and keep Snowflake as an adapter, so that other warehouses can be
added later. Supersedes
[0038](0038-serve-each-client-from-ducklake-or-snowflake.md),
[0059](0059-run-ducklake-loads-together.md),
[0078](0078-keep-a-week-of-ducklake-history.md),
[0084](0084-store-ducklake-data-in-a-bucket.md),
[0085](0085-fence-ducklake-writes-during-backup.md),
[0087](0087-relocate-ducklake-files-under-a-writer-hold.md),
[0090](0090-batch-ducklake-expiry-vacuum-catalog-and-compact-sources.md),
[0095](0095-share-ducklake-blocks-between-loads-and-builds.md),
[0096](0096-add-motherduck-as-a-serving-warehouse.md),
[0105](0105-keep-a-motherduck-lake-as-the-brands-own.md) and
[0112](0112-keep-small-load-changes-in-the-catalog.md). Keeps the one build
per history load of
[0064](0064-retry-ducklake-commits-and-build-once-per-history-load.md), whose
commit retries go.

## Context

The toolkit served three warehouses. Running a lake ourselves took backup,
relocation, compaction, snapshot expiry, a read cache, bucket credentials and
drills for each, and no client uses it. The one live client is on Snowflake,
which does that work itself.

The choice of warehouse was also spread out. Loads, drops, dbt's environment
and the staging check each matched on every warehouse by name, so adding one
meant finding them all.

## Decision

- **Snowflake is the only serving warehouse.** `warehouse: ducklake` and
  `warehouse: motherduck` are refused, and so is the `ducklake` block.
- **Each package reaches a warehouse through an adapter.**
  `analytics_client_config.warehouses` lists the names. In
  `analytics_ingestion.kit.warehouses` an adapter gives the database, the
  credential files and the dlt destination. In
  `analytics_transformations.warehouses` it names the variables that say where
  dbt builds, and checks the settings dbt would misread. Tests hold both
  registries, and dbt's outputs, to the list.
- **SQL that differs stays with the code that writes it**: dbt's dispatched
  macros, `kit.tables` and `snowflake_unchanged`. An adapter is not a second
  SQL layer.
- **Local DuckDB files stay** for local work and CI
  ([0029](0029-load-every-source-into-local-duckdb.md)). They are not an
  adapter, since no client serves from them. The upgrade rehearsal and the
  memory measurement now run on them.
- **A history trim runs only on DuckDB**, as its one-transaction deletion has
  not been built for Snowflake. That leaves it for local work.
  [0125](0125-remove-the-history-trim.md) removes it.

To add a warehouse: add its name, an adapter in each package, a dbt output and
the dispatched macros it needs, and a Compose overlay of the same name.

## Consequences

- A client on DuckLake or MotherDuck cannot take this release. It stays on
  12.0.0, or moves to Snowflake and loads its history again.
- There is no free serving warehouse until another adapter is added.
- No check in CI runs loads and builds against a serving warehouse: the drills
  that did used DuckLake. The Snowflake wiring is checked without connecting.
- The upgrade rehearsal runs one warehouse job at a time, so it no longer
  shows loads and builds running together.
- Migration from a lake is not provided.

## Alternatives considered

- **Keep the lakes behind the same adapter.** Rejected: the cost is the upkeep
  a lake needs, which an adapter does not remove.
- **Serve small clients from a DuckDB file.** Not chosen: a file takes one
  writing process at a time, which is why 0038 chose DuckLake.
