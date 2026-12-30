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
  selected it, the loads whose data it was the first to read, and whether those
  are all of them;
- the ones left unchanged, and those left out since their raw tables have
  never loaded, by ID;
- when each stored model that wasn't built last was;
- tests as counts, apart from models;
- the loads its models name, with run, job and end.

**A load is named only when the times leave no doubt.** Dagster's runs since the
model's last successful build say which loads wrote its datasets. A load is
named for a model when it succeeded, started after that build had read its
inputs, and ended before this build began to. A load that overlaps either read,
that failed and may have written first, that names no dataset, or that Dagster
no longer holds makes the list incomplete, and the entry says so. Where several
loads share a dataset, each job's `analytics/raw-tables` tag says which tables
it writes, so a load of another table isn't named. Two that merely ran close
together are never linked.

**A gap is said, not filled.** `loads_known: false` means other loads may be
new to the model too, missing times are null and never zero, and
`complete: false` that dbt stopped before it reported every model. A run that is
killed reports nothing.

**A report never changes how a build ends.** If it can't be made, the build
passes or fails as it would have, with a warning in its log and no entry.

**A small ledger outlives failed builds.** `models.json`, beside the kept build,
holds each stored model's last successful build: when, by which run, and the
marks of the inputs it read. The kept build can't serve: a build forgets it
before it writes. A ledger that is missing or unreadable counts as empty, so
the next report says unknown, and no build fails for it. A build takes the
models it may change out of the ledger before dbt starts, so one that is killed
leaves them unknown and the next build doesn't take credit for its work.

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
- Loads are read back at most seven days, and one entry lists at most 500. A
  model unbuilt for longer, or a longer list, says that not all are known.
- dbt's timings are its own per-model wall time. Models built side by side
  overlap, so their sum is not elapsed time.
