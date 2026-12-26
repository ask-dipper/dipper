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

Only `kit.writes.open_writes`, with exclusive access to the pipeline, may
finish this cleanup in `pipeline.working_dir`. It then calls dlt's
`normalize()` and `load()` for pending work. Sources keep no progress.

- **Unpublished extracts.** Retire recognized `ExtractStorage` scratch
  directories under `normalize/<uniq_id(8)>`. Leave unknown scratch alone.
- **First extract without a default schema.** If dlt publishes an extract
  before saving the default schema, `normalize()` and `load()` both return
  `None` on retry. Require one intact first-run extract, no normalized or
  completed packages and no matching `load/new` package. Its pre-read
  `.restore/state.json` must match the pipeline's `state.json`, with no
  schemas to restore. Clear only a lone temporary or matching first schema
  in `schemas/`, then retire the extract to `normalize/.retired-first-<id>`
  for deletion and read again. This relies on the source returning those
  rows again.
- **Duplicate extract.** Keep `load/normalized/<id>`. Retire the extract
  only if dlt confirms the same id and path with new jobs, the required
  package state and schema updates, and no signs of loading. For both
  scratch and duplicate cleanup, rename to `normalize/.retired-<name>`
  before recursive deletion so a retry can finish it.
- **Empty merge.** dlt deletes a jobless merge without publishing output.
  Leave readable extracts to dlt. Finish deleting a remnant only with no
  jobs, no matching `load/new` or `load/loaded` package and at most initial
  metadata in `load_package_state.json`. A truncate is pending work.
- **Refused rows** (added 2026-12-26). An extract whose rows a declared
  column type refuses fails each replay, which stopped every later load of
  that source. A source that keeps no cursor can read them again, so its next
  load retires the extract and reads. A pipe's extract stays, since its
  cursor has moved past those rows.

[The writer](../../packages/ingestion/src/analytics_ingestion/kit/writes.py)
checks the exact paths, job names, directory contents and state keys. It
rejects links in extract trees and allows partial layouts for interrupted
deletions. If it cannot verify a pending package for cleanup, it stops and
retains it.

## Consequences

This covers interrupted cleanup, not every interruption:

- **Split directories.** On `EMFILE` (too many open files), dlt's
  `FileStorage.rename_tree` can move files one by one, children first.
  A kill partway through publication can leave jobs split between `load/new`
  and `load/normalized`, without the required metadata in the latter.
  Recovery then refuses the duplicate. A split between `normalize/<scratch>`
  and `normalize/extracted` can reopen normally before jobs move but stop
  with `Cannot verify empty dlt package; extract retained` once jobs move
  without their schema. Stop writers, preserve the working
  directory, correct the file limit and inspect both sides and the extract
  for that id before deciding what can be replayed. Do not blindly discard
  either side.
- **Append retries.** A destination can commit a job before dlt records its
  completion in `PackageStorage.save_pending_transition`. A kill in that
  gap can repeat an append on retry, as reproduced on DuckDB. This cleanup
  cannot guarantee exactly-once writes. Built-in sources merge or replace;
  an append pipe without a cursor adds a full copy on every read, so a
  retry can add two: the pending read and the new one.

Recovery depends on dlt's publication order and private layout, not just its
API. **On every dlt upgrade**, before changing the pin, verify those
assumptions against the candidate. Rerun all cases in the ingestion tests
[test_load_interruptions.py](../../packages/ingestion/tests/test_load_interruptions.py)
and [test_first_extract.py](../../packages/ingestion/tests/test_first_extract.py)
with that version, including the tests that preserve uncertain duplicates,
unknown files and pending work. Do not move the pin until they pass.
If dlt gains equivalent public recovery, prefer it over maintaining this
exception.
