# 0099: Finish interrupted dlt normalization

Date: 2026-12-23

## Status

Accepted. Amends [0058](0058-sources-are-orchestrator-agnostic.md).

## Context

dlt 1.31.0 commits normalization in two steps. In `dlt/normalize/normalize.py`,
`LoadStorage.commit_new_load_package` moves `load/new/<id>` to
`load/normalized/<id>`. Only then does dlt recursively delete
`normalize/extracted/<id>`. A crash can leave the same load in both queues,
with some or all of the extract still there.

Restarting does not choose the published copy. `Pipeline.run` normalizes
pending extracts **before** loading normalized packages. `Normalize.run`
reads every extract, even one whose id is already normalized. A partial
extract can be unreadable; a complete one would try to publish over a
nonempty directory. And when `run` loads pending packages it returns
without extracting the new data it was given.

The `normalized` and `deleting` cases of `test_interrupted_packages_are_not_progress`
stop a real DuckDB writer just after that move, the latter after removing
`started_jobs` too. On reopening, both queues contain job bytes but the
warehouse still has the old rows. Calling `Pipeline.run` directly at either
point reproduced `Directory not empty` on DuckDB: dlt tried to rename
`load/new/<id>` over `load/normalized/<id>`. Dropping pending packages by
hand would throw away the output still to be loaded. In `deleting` the
test interrupts cleanup a second time. After recovery, rows match an
uninterrupted load, job files are gone and coverage has not advanced.

## Decision

Only [kit.writes](../../packages/ingestion/src/analytics_ingestion/kit/writes.py)
may finish this cleanup in dlt's private working directory. The caller must
hold the pipeline exclusively. Before accepting new writes, `open_writes`
cleans up as follows, then calls dlt's `normalize()` and `load()` for
pending work. Sources still keep no progress of their own. Paths below are
relative to `pipeline.working_dir`; the expected load id is `[0-9]+\.[0-9]+`.

- **Unpublished extracts.** `ExtractStorage` stages packages under
  `normalize/<uniq_id(8)>/<id>` (16 lowercase hex digits for the scratch
  name) before moving them to `normalize/extracted/<id>`. Retire only
  recognized scratch directories. They can also hold one 16-hex temporary
  schema file, not enough evidence on its own. Leave unrecognized scratch
  alone.
- **First extract without a default schema.** A first run can publish an
  extract before dlt saves the pipeline's default schema. Then `normalize()`
  and `load()` both return `None` on every retry. Require `first_run`, a
  single intact extract with `schema.json` and `.restore/state.json`, no
  normalized or completed packages and no matching `load/new/<id>`. The
  parsed snapshot must equal the pipeline's `state.json` and there must
  be no `.restore/schemas`. Otherwise stop. dlt saves the schema before
  state, so first clear that interrupted save: `schemas/` must be empty
  or contain only one regular file, either a temporary file named with
  16 lowercase hex digits or `<name>.schema.json` matching the extract's
  `schema.json` in name and parsed content. Refuse anything else. Rather
  than use dlt's `abort_packages()`, which deletes in place, rename to
  `normalize/.retired-first-<id>` before deleting it and reading again.
  `test_pipe_replays_after_interrupted_cleanup` kills the writer on either
  side of that rename and mid-deletion; the next open finishes cleanup.
- **Duplicate extract.** Require one extract or retired copy for the same
  load id as a published package. Check that dlt reports
  `normalized` at `load/normalized/<id>` with new jobs, both
  `load_package_state.json` and `schema_updates.json` present and the five
  directories below empty. Keep that output. For both scratch and duplicate
  cleanup, rename the input to `normalize/.retired-<name>` before recursive
  deletion. A retry can finish deleting a partial retired tree.
- **Empty merge.** dlt deletes a jobless merge directly, without publishing
  output. Leave readable extracts to dlt. If `schema.json` or `new_jobs` is
  missing, finish deleting only a recognized remnant with no jobs and no
  matching `load/new` or `load/loaded` package. If `load_package_state.json`
  survives, it must have exactly the initial keys `_state_version`,
  `_state_engine_version`, `_version_hash` and `created_at`. Even without
  jobs, a truncate command is pending work.

An intact extract requires `load_package_state.json`, `new_jobs`
and five empty directories: `started_jobs`, `completed_jobs`, `failed_jobs`,
`.exceptions` and `.pending_transitions`. The only other allowed entries
are `schema.json` and `.restore` containing only `state.json` and/or
`schemas/*.schema.json`. Job filenames must match
`[^.]+\.[0-9a-f]{10}\.0\.(typed-jsonl|parquet|model)(\.gz)?`.
Interrupted deletions may leave subsets. Reject links in these trees. If a
duplicate or empty remnant cannot be verified, stop and retain the files.

## Consequences

This covers interrupted cleanup, not every interruption:

- **Split directories.** On `EMFILE` (too many open files), dlt's
  `FileStorage.rename_tree` can move files one by one, children first.
  A kill partway through publication can leave jobs split between `load/new`
  and `load/normalized`, without the required metadata in the latter.
  Recovery then refuses the duplicate. Stop writers, preserve the working
  directory, correct the file limit and inspect both sides and the extract
  for that id before deciding what can be replayed. Do not blindly discard
  either side.
- **Append retries.** A destination can commit a job before dlt records its
  completion in `PackageStorage.save_pending_transition`. A kill in that
  gap can repeat an append on retry, as reproduced on DuckDB. This cleanup
  cannot guarantee exactly-once writes. Built-in sources merge or replace;
  a client pipe that appends must account for possible duplicate rows.

Recovery depends on dlt's publication order and private layout, not just its
API. **On every dlt upgrade**, before changing the pin, verify those
assumptions against the candidate. Rerun all cases in the ingestion tests
[test_load_interruptions.py](../../packages/ingestion/tests/test_load_interruptions.py)
and `packages/ingestion/tests/test_first_extract.py`
with that version, including the tests that preserve uncertain duplicates,
unknown files and pending work. Do not move the pin until they pass.
If dlt gains equivalent public recovery, prefer it over maintaining this
exception.
