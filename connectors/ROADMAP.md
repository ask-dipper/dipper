# Roadmap

## Goal

A reliable, reusable set of data pipelines for common direct-to-consumer (D2C)
sources. It runs in Docker on one server per brand and uses open-source tools,
so a brand pays only for compute and, if it chooses Snowflake, warehouse usage.

The toolkit is how data gets into Dipper, and later how it gets out to other
tools ([Phase 7](#phase-7-reverse-etl-paused)). It loads each source, cleans it
into staging models, schedules the work and checks its quality. It does not build metrics, dashboards or
business-question marts
([ADR 0039](docs/adrs/0039-focus-the-toolkit-on-source-pipelines.md)). Each
brand or project that uses it has a small **client repository** that pins a
toolkit version and holds its own configuration and custom models
([ADR 0030](docs/adrs/0030-ship-a-toolkit-with-one-deployment-per-client.md)).

| Concern | Tool | Decision |
| --- | --- | --- |
| Serving warehouse | DuckLake (default), MotherDuck or Snowflake, per client | [0038](docs/adrs/0038-serve-each-client-from-ducklake-or-snowflake.md), [0096](docs/adrs/0096-add-motherduck-as-a-serving-warehouse.md) |
| Local development | DuckDB | [0028](docs/adrs/0028-develop-locally-before-shared-snowflake-release.md), [0029](docs/adrs/0029-load-every-source-into-local-duckdb.md) |
| Ingestion | dlt | [0017](docs/adrs/0017-ingest-data-with-dlt.md) |
| Orchestration | Dagster | [0012](docs/adrs/0012-orchestrate-assets-with-dagster.md) |
| Transformation | dbt Core | [0013](docs/adrs/0013-transform-data-with-dbt-core.md), [0037](docs/adrs/0037-build-marts-in-place-in-the-serving-warehouse.md) |
| Data quality | Elementary (open source) | [0033](docs/adrs/0033-check-data-quality-with-elementary.md) |
| Reverse ETL | dlt custom destinations | [0035](docs/adrs/0035-send-data-to-operational-tools-with-dlt.md) |
| Secrets | Environment files; no secret manager in the repo | [0032](docs/adrs/0032-read-secrets-from-environment-files.md) |
| Releases | Pinned toolkit versions, one client upgrade at a time | [0036](docs/adrs/0036-upgrade-clients-one-at-a-time-on-pinned-toolkit-versions.md) |

## Current focus: raw data pipelines and their staging

Set by the owner on 2026-11-12 and widened on 2026-11-16. Work goes into
loading raw data and, again, into the staging models and published records a
reader of the warehouse relies on.

Staging work has resumed. On 2026-11-16 the owner decided that all loading and
staging for the toolkit's clients happens here, and nowhere else. A client's
own models read the toolkit's staging tables, never raw tables, so staging for
a loaded source can no longer wait. The toolkit still builds no marts, metrics
or dashboards (ADR 0039).

- **Active now:** raw loading for [Phase 6](#phase-6-grow-the-source-library-active).
  The [source guides](packages/ingestion/README.md#source-guides) list what
  loads and what is staged today.
- **Evidence:** a raw pipeline or staging model is proven on local DuckDB
  with offline fixtures, plus a read against the live source where
  credentials exist. It does not need to reach a serving warehouse yet, and
  local results never prove one
  ([ADR 0028](docs/adrs/0028-develop-locally-before-shared-snowflake-release.md)).
- **Paused, not dropped:** the rest of Phase 3 (Snowflake credentials in the
  containers and remaining warehouse acceptance), Phase 4 (server deployment),
  Phase 5 (Elementary) and Phase 7 (reverse ETL).
- **Kept open:** `client.yaml`, the client repository split and the choice of
  DuckLake, MotherDuck or Snowflake stay as built, so later phases need no rework.

The reporting layer stays out of the toolkit under ADR 0039.

## When a source is done

| Stage | Required evidence |
| --- | --- |
| Raw reliable | The agreed history and entities load, with a recorded reason for each one left out. Keys, updates, deletions and coverage limits are defined. Failed loads recover. Offline fixtures cover pagination, nested data and recovery. |
| Staged | Staging models rename, type and key the raw data, with descriptions and personal-data classification. Required tests pass on DuckDB; running them on each serving warehouse waits with Phase 3. |
| Running | The source runs on its schedule in a client's warehouse, and failed runs alert the operator. |

Work stops at Staged while the current focus applies. A merged connector is
not a running source.

## Phases

Each phase ends with a check that a person can run. Phase numbers are stable
names, not the working order; the current focus above says which phase is
active.

### Phase 1: Strip back to the core (done)

Removed the marts, their contracts, the publication mechanism and 1Password, so
the toolkit starts from raw loads and staging models.

### Phase 2: Split the toolkit from the client (done)

Added `client.yaml`, versioned images and the
[sample client repository](examples/sample-client/README.md).

### Phase 3: Serve from DuckLake, MotherDuck or Snowflake (remaining wiring paused)

One `warehouse` setting in `client.yaml` already drives dlt and dbt, and the
`development` target runs DuckLake with a Postgres catalog. What remains:

- Wire Snowflake credentials into the `development` target.
- Run a real source on MotherDuck, which has only run synthetic loads and builds.
- Keep dbt tests running on each serving warehouse's adapter.

**Done when** the sample client loads and builds on a development target for
each of the three warehouses.

### Phase 4: Run the first client on a server (paused)

- Compose deployment for one server: Caddy with HTTPS, Postgres (separate
  databases for Dagster and the DuckLake catalog), Dagster, and the lake's
  data folder.
- Turn on the nightly [lake backups](docs/lake-backup.md) and test a restore on
  that server.
- Turn on the client's Shopify and Loop Returns sources with their schedules.
- Update the "Current stage" section of `AGENTS.md`, because this becomes the
  first real deployment.

**Done when** a fresh server goes from nothing to a scheduled Shopify run with
one documented command, and a restore from backup brings back the lake.

### Phase 5: Data quality with Elementary (paused)

- Add the Elementary dbt package and prove it on DuckDB, DuckLake and Snowflake.
- Volume checks on every enabled source; schema-change checks on staging.
  Freshness thresholds stay out of the toolkit; a client adds them when a
  business relies on the data.
- Dagster runs `edr` after each scheduled build to send Slack alerts and rebuild
  the report, served behind Caddy.

**Done when** a deliberately broken source on a client's development target,
such as an unexpected schema change, raises a Slack alert and shows in the
report.

### Phase 6: Grow the source library (active)

- First, comprehensive Shopify raw data. Continue with the remaining entity
  groups; purchase orders still need additional API access.
- Extend the library where a client needs a missing connector, such as
  Recharge, Stripe or Amazon Seller. Use dlt verified sources where they fit.
- Bring each loaded source to [Staged](#when-a-source-is-done).

**Done when** each source is staged, passes its tests on the serving warehouses
and is switched on for at least one client.

### Phase 7: Reverse ETL (paused)

Sends modeled data to the tools people work in, such as churn scores to an email
tool. It completes the job Dipper is for: bring data in, shape it, send it out.

- dlt custom destinations run as Dagster assets, with dry-run mode and recorded
  API responses for offline tests.
- First syncs: Klaviyo profile properties and segments, then Meta conversions.

**Done when** a Klaviyo sync for a client runs on schedule, repeats without
duplicates, and its dry run matches its real run.

## Not planned

These leave the roadmap under ADR 0039. A client may build them on top of the
toolkit, and a later decision record can bring them back.

- A metrics layer such as Cube, and dashboards such as Metabase.
- Generic marts: orders, customers, cohorts and lifetime value, blended ad cost
  per new customer, contribution margin.
- Business-question outcomes, such as a client's sales overview.
