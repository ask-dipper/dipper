# 0105: Run dbt as whole-project op jobs

Date: 2026-12-24

## Status

Proposed. Describes how dbt has run since 2026-11-21. The owner has not yet
said whether that replaces model assets or only comes before them. If
accepted, it amends [0003](0003-isolate-dagster-code-locations.md),
[0012](0012-orchestrate-assets-with-dagster.md) and
[0013](0013-transform-data-with-dbt-core.md), which ask for dbt models as
Dagster assets.

## Context

0012 asks for loaded and transformed data to be assets with declared upstream
dependencies, 0013 for Dagster to expose dbt's models as assets, and 0003 for
asset dependencies across code locations.

The transformations code location did so at first: `dagster-dbt` gave each
model an asset, inside the step that published marts from a candidate build.
The change that split the toolkit from its clients removed that step and the
assets with it on 2026-11-04 (ask-dipper/pipelines#6), and
[0037](0037-build-marts-in-place-in-the-serving-warehouse.md) records that
marts are now built in place. The unused `dagster-dbt` dependency went on
2026-11-15 (ask-dipper/pipelines#56). Why the model assets were not brought
back is not recorded.

[0044](0044-build-a-clients-dbt-project-after-its-loads.md) then added the
`dbt_build` job and its sensor. Later records narrow what a build does by dbt's
own state ([0079](0079-build-only-what-changed-since-the-last-build.md),
[0086](0086-build-only-the-tables-a-load-affects.md),
[0093](0093-check-only-affected-data-after-loads.md)). None of them says that
models are no longer assets.

## Decision

- **dbt runs in jobs of plain ops.** The transformations code location defines
  no assets. `dbt_build` runs one `dbt build` on the client's whole project,
  and dbt orders the models and tests.
- **The job, not Dagster's asset graph, decides what a build leaves out**, from
  dbt's manifest and the last successful build (0079, 0086, 0093).
- **A sensor joins the two code locations.** `dbt_build_after_loads` watches
  successful loads in the `ingestion` location and asks for a build (0044).
  0012 already allows sensors for this. No dependency between an ingestion
  asset and a dbt model is declared in Dagster.
- **Ingestion keeps its assets.** Raw tables stay assets with stable keys, and
  history loads stay backfills of their partitions.

## Consequences

- One build is one run and one place in the queue, and the `dbt_project`
  resource tag keeps two from overlapping
  ([0057](0057-run-loads-of-different-sources-together-where-the-warehouse-allows.md)).
- The transformations package needs no `dagster-dbt` version that agrees with
  its dbt and Dagster pins.
- Dagster shows no lineage from a raw table to a mart, no history per model and
  no test results as asset checks. The dbt docs site shows the models' lineage,
  and a failed build names every failed node in its reason.
- A person can't rebuild one model from Dagster. They start `dbt_build`, which
  builds the project.
- Dagster can't start a build from asset conditions, so the sensor's own rules
  for bursts, history loads and waiting builds must be kept and tested here.

If the owner rejects this, 0003, 0012 and 0013 stand and model assets are work
still to do.
