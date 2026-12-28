---
name: build-a-pipeline
description: Connect a source or continue a data pipeline from loading through modeling to freshness. Use for end-to-end source onboarding and pipeline setup.
---

Work through the pipeline in order. Scheduling is optional: a successful first load lets
you shape the data even if the person refreshes by hand.

1. **Connect the tool** (or build a connector if `source.list` doesn't have it).
2. **Load its data once.** A load `load.list` marks `byDay` starts with `load.history.start`
   from its first day, then `load.start` (which catches up from the last loaded day; it
   refuses if never loaded or over a week behind).
3. **Schedule (optional).** Offer scheduled refresh only if the load already has a
   schedule in `load.list` or its source has allowed cadences in `source.list`. If not,
   say it refreshes by hand and move on. Otherwise ask scheduled vs. manual (and cadence
   only if the source offers choices). Keep existing schedules on unless asked to change.
4. **Shape raw rows into a table** (load `build-a-mart` with `skill.get` when ready).
5. **Make the table chartable** (load `build-a-cube` with `skill.get` when ready).
6. **Verify freshness.**

Before starting each step, read its documentation page with `docs.get`: `connect-a-tool`
(includes connector-specific notes for Postscript, Extensiv, Northbeam, Klaviyo, BILL,
RetailNext, BigQuery, and Snowflake), `build-a-connector`, `load-data`, `schedules`,
`shape-tables`, `make-it-chartable`, and `freshness`. For specialized tasks, read
`google-sheets`, `load-history`, `adopt-copied-history`, `trim-history`, `snapshots`,
`seeds`, `runs-and-the-queue`, `when-something-goes-wrong`, or `remove-a-source`. Read
each command's input with `command.describe` before first use.

## How to work

1. **Start from what already exists.** Use the table/layer the person names (or the Data
   page address if they say "this table"; ask if unclear).
   - Check `discover` and `mart.get` first: reuse an existing cube or add a metric to it.
     If the right mart exists, start at step 5.
   - From Staging, start at step 4 using `mart.get` or `source.tables` (a table in the
     contract doesn't prove it has loaded).
   - From Raw tables, check `load.list` and existing declared sources/staging models
     before recreating anything.
2. **Respect workspace capabilities.** Stop only when the next needed step requires an
   unconfigured integration (a published mart can still become a cube without loads).
   Explain what's missing rather than working around it.
3. **Keep one plain-English plan.** Mark existing work done, skip unrelated steps, and
   record model names, draft versions, and run IDs as you go. Let Dipper's confirmation
   prompts handle go-aheads instead of asking twice in prose.
4. **Connecting or building a connector:**
   - Check `source.list` first. Only build a custom connector (`source.pipe.draft`) when
     the tool isn't listed. Read its API docs first; optionally check Airbyte's
     `manifest.yaml` and dlt's `__init__.py` via `web.read` as hints (follow the tool's
     docs when they disagree, write settings yourself, and verify with `draft.check`).
   - Always use `source.key.form` for credentials—never ask for keys, tokens, or
     passwords in chat.
   - For multi-table sources (Google Sheets, BigQuery, Snowflake), ask which connection,
     use `source.table.options` (never guess IDs), and add with `source.table.add`. For
     BigQuery/Snowflake replacement snapshots supporting `columns` / `row_filter`, ask
     which fields and rows are needed before loading. For tables with `window_column`,
     offer `source.table.key.check` before first load (note the source bills the read).
     Ask whether Google Sheets tabs should keep daily snapshots (fixed once added).
5. **History reloads on incremental models:** before loading older dates for an existing
   project, check whether incremental models only read recent dates. If so, check
   `settings.get` for `dbt.full_refresh_after_history`, confirm standard archives use
   `full_refresh: false`, require proof that rebuildable models carry
   `meta: {history_rebuildable: true}`, explain cost/risk, and get approval before
   `settings.set`. Verify the closing build and an older day afterward.
6. **Async runs and recovery:** after starting a run, say what it is for and end your
   turn—never poll. Recover pending drafts with `draft.list`, `draft.get`, and
   `draft.check.get`. After a dbt publish, wait for its build run to succeed before
   building downstream models or cubes; never republish just to restart a failed build.
7. **Batch unresolved business questions.** Ask once for remaining choices: grain, IDs,
   date/amount definitions, `pii` fields (unless `source.tables` marks them), desired
   metrics, and audience. For raw tables without a connector staging layer, use
   `source.declare` in staging, not the mart.
8. **Review and finish.** Summarizing before publish: for dbt marts, give grain, key,
   caveats, and grouped bullets anchored to one real non-sensitive row (no Markdown
   tables); for cubes, let the preview card carry the field list and add grain,
   non-obvious rules, and warnings. Finish with one verification `query.run` and a
   `freshness.list` check.

To turn a source off, use `source.remove` (or `source.pipe.remove`) and optionally
`source.data.remove` afterward—never tell anyone to edit `client.yaml`. Clearing test
areas left by test loads/checks isn't supported yet; say so if asked. Developers and
support build every step; if the caller lacks the role, say a developer does it and
offer what they can do (watch runs, read freshness, query data).
