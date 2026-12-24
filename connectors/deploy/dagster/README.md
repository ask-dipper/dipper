# Dagster control plane

Owns the independent control-plane dependency project, instance configuration,
and registration of the ingestion and transformation code locations.

Each instance file, `instances/<kind>/dagster.yaml`, uses PostgreSQL metadata storage, a queued run coordinator, and
DockerRunLauncher. Each run uses its code location's image, a non-root user,
bounded memory/CPU, and a fresh temporary directory. Only the webserver and
daemon receive the Docker socket. Code-location container contexts declare the
volumes and additional environment values their runs receive.

There is one instance per kind of warehouse, and they differ only in their run
limits. `instance.yaml` holds the settings once and
`scripts/dagster_instances.py` holds each instance's limit;
`python3 scripts/dagster_instances.py --write` builds the instance files, and
the shared check fails when they differ ([ADR 0060](../../docs/adrs/0060-check-a-drafts-rules-beside-any-run.md)).
`instances/duckdb/` admits one run that opens the warehouse at a time, because
a DuckDB target's runs share a working file. `instances/concurrent-writers/`,
for DuckLake, MotherDuck and Snowflake, admits four, so loads of different sources, a
build and a check of a draft run together
([ADR 0057](../../docs/adrs/0057-run-loads-of-different-sources-together-where-the-warehouse-allows.md),
[ADR 0059](../../docs/adrs/0059-run-ducklake-loads-together.md)). Both admit
one rules check beside those runs. Compose sets `DAGSTER_HOME` to the target's
instance. Every process that opens the instance reads it, so the code
locations have it and the run launcher passes it to each run. Raising a limit
requires a measured, reviewed change.

The offline instance tests compare each concurrency limit with the tags in
`analytics_client_config.run_tags`. The control plane installs that package
so `check-concurrency.py` can exercise the coordinator with the same tags as
the jobs. `./scripts/platform local admission` runs it for every instance in one
container, without a stack; `ci verify` runs it too.
It rebuilds the shared `analytics-control-plane:local` image.

The definitions tests in [ingestion](../../packages/ingestion/tests/test_definitions.py)
and [transformations](../../packages/transformations/tests/test_definitions.py)
require every job except the `scaffold_check` diagnostic to declare its lane
with the `analytics/run-lane` tag. The queued coordinator limits each lane:

- `work`: up to three runs for loads, builds and warehouse maintenance.
- `check`: one run for checks that use the warehouse, lookups or cleanup of
  scratch data from checks.
- `rules`: one run for checks that open no warehouse.

Runs in `work` and `check` also carry `analytics/uses-warehouse: true` and
share the warehouse limit. On DuckDB they take turns, but a `rules` check
can still run alongside either one.

Run monitoring stops a run past its `dagster/max_runtime` tag, and a run
without one after 6 hours (`max_runtime_seconds`), such as a backfill started
from an asset. Lake maintenance deletes a DuckLake file only once it is older
than the longest of these limits plus an hour
([ADR 0078](../../docs/adrs/0078-keep-a-week-of-ducklake-history.md)), so a
job's limit is part of that guarantee.

A failed run is not launched again unless its job opts in with a
`dagster/max_retries` tag: loads (once, after a crash but not a failed step) and
`dbt_docs` (twice). The definitions tests hold both packages to this;
ingestion's recognises a load by its `_load` job name
([ADR 0102](../../docs/adrs/0102-retry-a-run-only-where-its-job-opts-in.md)).

Jobs that share writable state declare the `analytics/exclusive-resource` run
tag with the same value. The queued coordinator admits one run per value at
a time, even for jobs launched manually. The `dbt_project` value protects
the dbt project's relations and generated docs. A build cannot replace a
staging relation between the ownership check and deletion, or commit while
old snapshots expire.

Loads that draw on one upstream quota declare the `analytics/api-budget` run
tag with the same value, from `api_budget` in their source declarations. The
coordinator admits one run per value at a time, even when the runs write
different datasets. The ShopifyQL reports share `shopifyql` and the Meta Ads
sources share `meta-ads`
([ADR 0106](../../docs/adrs/0106-make-loads-that-share-an-api-budget-take-turns.md)).

Declare these tags in the owning package; instance configuration stays
source-agnostic. Queue priorities determine which waiting run goes next,
but do not preempt running work. Long snapshots can still delay other runs.

In this stack the exclusive-resource and API-budget tags serialize competing
Shopify loads: two loads of one dataset, or two ShopifyQL reports.
The source itself takes a window and tables and holds no Dagster lock; an
independent caller must serialize its own writes
([ADR 0058](../../docs/adrs/0058-sources-are-orchestrator-agnostic.md)).

In the smoke checks, the webserver runs `smoke-dagster.py` against its own GraphQL API:
it waits for both code locations to load, launches `scaffold_check` in each
and `dbt_docs` in transformations, and checks that the docs site requires its
password and serves the pages that job wrote. Artifacts and compute logs use
the persistent artifacts volume.

Every exact pin that more than one Python project declares, Dagster's
included, must match; `scripts/check-versions.sh` verifies this before package
checks. `sh scripts/pin.sh <name> <version>` changes a pin in every project
that declares it and relocks them. SQLAlchemy is pinned to 2.0.54 because Dagster 1.13.25's storage failed
under 2.1 during actual run submission.

Before changing the dlt pin, verify its private package layout and rerun
[the interruption tests required by ADR 0099](../../docs/adrs/0099-finish-interrupted-dlt-normalization.md).

Before a Dagster upgrade that migrates metadata storage, back up the PostgreSQL
volume and drain queued and running jobs.

```sh
./scripts/platform local up
./scripts/platform local smoke
```

See [code-location isolation](../../docs/adrs/0003-isolate-dagster-code-locations.md)
and [isolated run containers](../../docs/adrs/0004-launch-dagster-runs-in-isolated-containers.md).
