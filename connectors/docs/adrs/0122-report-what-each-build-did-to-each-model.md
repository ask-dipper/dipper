# 0122: Report what each build did to each model

Date: 2026-12-30

## Status

Proposed. Extends
[0079](0079-build-only-what-changed-since-the-last-build.md),
[0086](0086-build-only-the-tables-a-load-affects.md) and
[0117](0117-compare-snowflake-build-inputs-by-table.md).

## Context

`dbt_build` is one Dagster run for a whole project, and most runs build only
the models whose inputs changed. A person who asks which models ran today, why
one did, or how long it took can't tell from the run: a run that succeeded may
have built two models and left ninety alone.

This is what a build leaves today, and how long each part lasts:

| Evidence | Holds | Lasts |
| --- | --- | --- |
| Dagster run and its tags | when it was asked for, started and ended; the loads or schedule that asked | as long as the instance keeps runs |
| Step output or failure metadata | skipped raw tables, counts of kept views and tables | with the run |
| Asset materializations | none: `dbt_build` is one op, not a set of assets | – |
| dbt's `run_results.json` | each node built, its status and timing | until the run ends: its target folder is temporary |
| Kept build (`ANALYTICS_DBT_STATE_PATH`) | the manifest and the inputs last built from | until the next build starts, which forgets it first |
| Selection (`AfterLoads`) | why each model was built or left alone | never written |

So the reasons and per-model results are lost when the step ends, and only the
producer can record them. Reading dbt's logs back would expose SQL and break
with each dbt version.

## Decision

**Each build reports one JSON metadata entry, `model_results`**, on its step's
output when it passes and on its failure when it doesn't. It lists:

- each model, seed and snapshot dbt ran: built, failed, or skipped after a
  failure, with its start, end and seconds where dbt gave them, why the run
  selected it, the raw datasets it reads that had changed, and when the model
  last read its inputs before;
- the ones left unchanged, and those left out since their raw tables have
  never loaded, by ID;
- when each stored model that wasn't built last was;
- tests as counts, apart from models;
- the loads that ended since the oldest of those reads, with run, job, dataset
  and end.

A consumer finds the loads a model was the first to include by matching its
datasets and dates to that list. A load that matches nothing is never given as
the cause of a model.

**A gap is said, not filled.** `inputs: null` means the build can't compare an
input, `since: null` that no earlier read is known, missing times are null and
never zero, and `complete: false` that dbt stopped before it reported every
model. A run that is killed reports nothing.

**A small ledger outlives failed builds.** `models.json`, beside the kept build,
holds each stored model's last successful build: when, by which run, and the
marks of the inputs it read. The kept build can't serve: a build forgets it
before it writes. A ledger that is missing or unreadable counts as empty, so
the next report says unknown, and no build fails for it.

**The entry holds names, times, counts and codes only.** No SQL, no compiled
code, no dbt message, no row or relation name goes in it.

`contract.json` publishes the label, its format number and its codes under
`dbt_jobs.model_results`. A change that an existing reader would misread raises
the number.

## Consequences

- Anyone with the Dagster instance can say what a build did, with no warehouse
  query and no new credential.
- The history lasts as long as the instance's runs, which Dipper Connectors
  doesn't purge. Runs from before this version have no entry and stay unknown.
- A model's cause is as good as its input marks. A client's own raw data
  without `_dlt_loads`, or a model that queries the warehouse as it renders,
  reports an unknown input.
- Loads are read back at most seven days. A model unbuilt for longer reports
  the datasets that changed, and loads older than that as unknown.
- dbt's timings are its own per-model wall time. Models built side by side
  overlap, so their sum is not elapsed time.
