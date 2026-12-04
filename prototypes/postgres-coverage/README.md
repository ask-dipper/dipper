# Prototype: Postgres-backed freshness

**Question:** Can Dipper read published coverage with the metrics warehouse down, and refresh a
Home tile on a successful build without reusing stale Cube results?

**Result:** Yes in an isolated local stack with two Postgres databases, Cube v1.8.15, and Dipper's
actual coverage reader and Home mirror. One small synthetic model stands in for the warehouse and
a SQL transaction stands in for dbt. The probe does not change production code or require a client
repository, credentials, Snowflake, or Dagster.

## Run

From the Dipper root, with Node 24, installed workspace dependencies, Docker Compose using a
**local Docker daemon**, and the `postgres:18.4` and `cubejs/cube:v1.8.15` images available locally:

```sh
node prototypes/postgres-coverage/probe.ts
```

The probe starts its own containers with a random project name and port, and attempts cleanup on
completion or an ordinary failure. A forced stop can leave a `dipper-coverage-probe-*` Compose
project behind. Budget about two minutes. It checks that:

1. Home shows the initially published numbers and cutoff.
2. A failed build does not change either, even after ingestion coverage advances.
3. A successful build publishes the cutoff it captured at the start, even when ingestion coverage advances during the simulated build. Home shows the new numbers despite a warm Cube cache.
4. A backfill refreshes Home even when the cutoff does not change.
5. With the metrics database stopped, a coverage query returns a new value written only to Postgres. Home still returns its previously mirrored numbers and cutoff without calling Cube’s data endpoint.

Run with `--without-cache-bypass` to reproduce the stale result in check 3. With the pinned Cube
version, `POST /load` takes `cache: "no-cache"` in the JSON body **alongside** `query`. The probe adds
this only to its own coverage reads and build-triggered refresh calls. An ordinary read of a cached
Home tile does not call `/load`.

## Disposition

Keep as a disposable local proof, not a deployment. It does not test a live dbt build, concurrency,
partial dbt failures, Cube startup during a warehouse outage, or Snowflake. Production work would need a post-success publisher in the live
build job, retry handling, a version-aware refresh in Dipper, and a check on dedicated Snowflake test
infrastructure. The warehouse's ingestion coverage contract stays unchanged.
