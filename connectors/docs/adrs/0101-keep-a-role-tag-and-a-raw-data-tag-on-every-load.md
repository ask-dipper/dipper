# 0101: Keep a role tag and a raw-data tag on every load

Date: 2026-12-23

## Status

Accepted. Extends [0042](0042-ship-a-contract-with-each-release.md) with the job
role. Amends [0055](0055-look-at-a-raw-dataset-through-a-job.md) and
[0080](0080-count-a-run-as-a-load-by-its-tag.md).

## Context

Two job tags say that a job is a load. [0080](0080-count-a-run-as-a-load-by-its-tag.md)
added `analytics/loads-raw: "true"` so that the build after loads counts only
runs that load raw data. Release 7.3.0 then gave every startable job an
`analytics/job-role`, so that a tool can tell a load from a lookup, a check or a
deletion that also has a schedule or a dataset. The role reached `contract.json`
with no record of what it promises.

`kit.dagster.load_job` builds every load and sets both tags, so today they mark
the same jobs. Nothing held them together: a job that carried only one would be
a load to some readers and not to others, with no error.

## Decision

Keep both tags. Every load carries both, and no job carries one without the other.

| Tag | What it says | Who reads it |
| --- | --- | --- |
| `analytics/job-role: load` | What kind of work a person or tool would start | Dipper, to list loads; `raw_look`, to find the datasets it may read |
| `analytics/loads-raw: "true"` | A successful run of this job loaded raw data | The `dbt_build_after_loads` sensor, from each run; the check that a schedule waits only for loads (`kit/calendar_ticks.py`) |

The role is for tools and is in `contract.json`. The raw-data tag is internal and
is not. We considered keeping only the role. Running deployments already use
`analytics/loads-raw`, and removing it would break them to save one line.

### What the contract promises

- **`startable_jobs.role_tag`** names the tag. Every startable job carries it,
  with one value.
- **`startable_jobs.role_values`** lists every value the tag can have:

  | Role | The job |
  | --- | --- |
  | `load` | Loads a source, one of its tables or a published pipe into its raw dataset |
  | `build` | Builds the client's dbt project |
  | `lookup` | Only reads, and reports what it found |
  | `check` | Tries a draft or a planned change, and changes no data that a client uses |
  | `maintenance` | Deletes, trims or moves data |

- **A role is not permission.** Only `analytics/startable` says that a job may be
  started by hand. The role says nothing of the job's lane either.
- **Changes.** A new role is an added entry, so a consumer passes over a role it
  does not know. Renaming the tag, or renaming or removing a role, is a breaking
  change ([0076](0076-reserve-major-versions-for-shape-changes.md)). So is giving
  a role another meaning, which no check finds; a reviewer does.

`startable_jobs.role_values` lists what jobs do. `schedule_tags.role_values` lists
what schedules do for a job ([0077](0077-pair-source-refreshes-with-described-audit-schedules.md)).

### Jobs that touch raw data but are not marked as loads

These carry neither the `load` role nor the raw-data tag.

- **Dagster's implicit asset job** takes no tags from us. In ingestion it only
  loads raw data, so the sensor counts it by name, as 0080 says. Dipper does not
  list it.
- **`raw_upgrade` and `source_history_trim`** change raw tables but load nothing
  from a source. 0080 says why they start no build.
- **`source_check`** loads a draft's sample into a scratch dataset. Its role is
  `check`.

## Consequences

- Tests hold the rule. In ingestion, the jobs that write raw assets are exactly
  the jobs with each tag, for a client with every source and a pipe on each
  warehouse (`packages/ingestion/tests/test_source_contract.py`). In
  transformations, no job carries either
  (`packages/transformations/tests/test_jobs_contract.py`).
- A new load made with `load_job` needs nothing more.
- A job that should have one tag without the other, such as a load no person may
  start, fails the test. Whoever adds it records the exception here and in the test.
- Two tags stay where one would do. A reader picks by the table above.
