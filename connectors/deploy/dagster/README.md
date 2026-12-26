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

The daemon checks the queue every two seconds (`dequeue_interval_seconds`).
Each pass reads running and queued runs from Postgres even when there is
no work. This halves polling from the previous one-second interval. A new
run waits about one second on average for the next check.

Separately, Compose sets `DAGSTER_EVENT_LOG_CONSUMER_DAEMON_INTERVAL_SECONDS`
to 15. This daemon reads completed runs and saves its position in Postgres
even when it finds no runs. A crash can now wait up to 15 seconds for Dagster
to notice it needs a retry. The jobs that retry and their limits stay the
same ([ADR 0102](../../docs/adrs/0102-retry-a-run-only-where-its-job-opts-in.md)).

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

Declare these tags in the owning package; instance configuration stays
source-agnostic. Queue priorities determine which waiting run goes next,
but do not preempt running work. Long snapshots can still delay other runs.

In this stack the queued coordinator serializes competing Shopify loads.
The source itself takes a window and tables and holds no Dagster lock; an
independent caller must serialize its own writes
([ADR 0058](../../docs/adrs/0058-sources-are-orchestrator-agnostic.md)).

In the smoke checks, the webserver runs `smoke-dagster.py` against its own GraphQL API.
It waits for both code locations to load, launches `scaffold_check` in each
and `dbt_docs` in transformations, and checks that the docs site requires its
password and serves the pages that job wrote. Artifacts and compute logs use
the persistent artifacts volume. In the CI fixture it also checks both
locations' published metadata and replaces both servers before launching jobs.

Every exact pin that more than one Python project declares, Dagster's
included, must match; `scripts/check-versions.sh` verifies this before package
checks. DuckDB alone differs, between loads and dbt
([ADR 0110](../../docs/adrs/0110-build-on-duckdb-2-and-read-the-bucket-directly.md)).
`sh scripts/pin.sh <name> <version>` changes a pin in every project that declares it and relocks them. SQLAlchemy is pinned to 2.0.54 because Dagster 1.13.25's storage failed
under 2.1 during actual run submission.

Before changing the dlt pin, verify its private package layout and rerun
[the interruption tests required by ADR 0099](../../docs/adrs/0099-finish-interrupted-dlt-normalization.md).

Before a Dagster upgrade that migrates metadata storage, back up the PostgreSQL
volume and drain queued and running jobs.

## Reloading a code location

Each location runs a single Python server. Its entrypoint replaces it after
a clean shutdown ([ADR 0114](../../docs/adrs/0114-restart-code-locations-to-read-new-definitions.md)).
After changing the mounted `client.yaml` in place, a tool can use Dagster's
private GraphQL API to have the affected location read it again.

1. Read `workspaceOrError.locationEntries` and save the entry's `versionKey`.
   Only proceed when its `displayMetadata` includes the key and value from
   `contract.json` under `code_location_reload` (`analytics/reload` = `restart`).
2. Call `shutdownRepositoryLocation(repositoryLocationName: …)` once.
   The entrypoint starts a new server inside the same container. Dagster's
   ordinary reload action can keep the original definitions.
3. Wait for a different `versionKey` for that location and a
   `RepositoryLocation` in `locationOrLoadError`. A connection error can be
   temporary. Verify the jobs and schedules show the intended settings.
4. If the definitions fail, restore the file and repeat the procedure. Find
   the location in the workspace even when it has no working repository.
   Serialize edits through recovery so two shutdown requests cannot overlap.

An operator can also use `scripts/platform local compose restart ingestion`
or `transformations` on a local stack. If an editor replaced the mounted file
instead of writing it in place, recreate the affected container to refresh
the bind mount. Running jobs keep their own containers. A new launch may
have to wait for the replacement server. A schedule due during the gap
can briefly show a failed tick. Dagster retries the same tick on the next
scheduler pass, usually a minute later. Check that tick before starting a
replacement by hand.

```sh
./scripts/platform local up
./scripts/platform local smoke
```

See [code-location isolation](../../docs/adrs/0003-isolate-dagster-code-locations.md)
and [isolated run containers](../../docs/adrs/0004-launch-dagster-runs-in-isolated-containers.md).
