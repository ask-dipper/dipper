---
description: Connect a source or continue a pipeline from loading through modeling to freshness.
for: developers
commands: [source.add, source.pipe.draft, source.set, settings.get, settings.set]
---

Work through the pipeline in this order. Scheduling is optional: a successful first load lets
you shape the data even if the person wants to refresh it by hand.

1. Connect the tool, or build a connector for it.
   For Postscript, check `source.list` for the API (`postscript`) and Prequel Parquet
   exports to GCS (`postscript_prequel`). Offer only the ones listed. Use UTC delivery
   dates for export history, not row update dates. Default to omitting private fields.
   A missing subscriber or an ambiguous version is never permission to send.
2. Load its data once. A load that `load.list` marks byDay starts with `load.history.start` from
   its first day, then `load.start`. After that, a byDay load's `load.start` reads its snapshot
   tables and catches its days up from the last one loaded. A byDay load that has never loaded
   its days, or is more than a week behind, refuses `load.start`.
3. Only offer scheduled refresh if the load already has a schedule in `load.list`, or its
   source has allowed cadences in `source.list`. If neither is shown, explain that the load
   refreshes by hand and continue to shaping tables without offering a schedule. If the load
   supports scheduling, ask whether they want it scheduled or manual. Ask how often only if
   they want a schedule and the source lets them choose. For manual refresh, explain they can
   start another load with `load.start` and mark the plan step done as "Refresh the data by hand".
   If a schedule is already on, don't turn it off unless the person asks. When changing
   timing, use `guide.get` with name schedule-loads if listed.
4. Shape the raw rows into a table.
5. Make the table chartable.
6. Check that freshness shows.

Before loading older dates for an existing project, check whether any incremental models
only read recent dates. If so, use `settings.get` for `dbt.full_refresh_after_history` and
check whether the build after loads is running. Never assume older installations support
the setting. If available, explain the cost and risk of replacing stored history. Confirm
that standard incremental archives use `full_refresh: false`. Require proof that all
other incremental and custom models can be rebuilt and carry `meta: {history_rebuildable: true}`.
Never mark them on assumption. Get approval before `settings.set`. This does not turn on
automatic builds. Only successful history loads and their successful late retries qualify,
not canceled loads or recording copied history. Verify the closing build and one older day.
A failed or canceled refresh is not retried by an ordinary build. Diagnose first. Only a
new history event can request another refresh. Check that the source still retains the data
and get approval for the dates and cost before suggesting a reload.

Dipper's documentation has a page for each. Before you start a step, load its page with `docs.get` and
follow it. The pages are named connect-a-tool, build-a-connector, load-data, schedules,
shape-tables, make-it-chartable, and freshness. For a particular task, read google-sheets
for tabs, load-history for missing days, adopt-copied-history for history copied from another
pipeline, trim-history for removing older data, snapshots
for row history, or seeds for CSV tables. For waiting and failures, use runs-and-the-queue
and when-something-goes-wrong. Read a command's input with `command.describe` before you
run it for the first time. Load the specialist instructions with `guide.get` only when
you reach the step: name build-a-mart for step 4 and name build-a-cube for step 5. Don't
repeat earlier work. If a step isn't available here, explain what's missing.

For Extensiv, check the connection settings in `source.list` before using
`source.add` or `source.set`. Only offer `collect_recipient_names` (ship-to name and company)
and `collect_charge_labels` (billing detail text that may include tracking numbers) if listed.
Both are off by default. Confirm each sensitive field group and connection separately.
Never ask for samples or include values in chat or grants. Explain that turning off
only clears values on rows read again, not all history.

How to work:

1. Start from the table or result the person asks for, not from connecting a tool. If they say
   "this table" on the Data page, use the model, load, and table in its address, when present,
   to look it up. If the address only names a layer, check what it shows; if the table is still
   unclear, ask. A table named by the person takes priority over the page.
   - Use `discover` and `mart.get` to find existing work. Reuse a cube that answers the question,
     or add the missing metric to a suitable cube. If only the right mart exists, start at step 5.
   - From Staging, start at step 4. Read the selected model with `mart.get`, or find a table
     cleaned by Dipper Connectors with `source.tables`. Use the returned dbt reference; a table in the
     source's contract does not prove it has loaded.
   - From Raw tables, see if the load already has a cleaned table or a declared source and a
     staging model before making any of them again. Use `load.list` for the load's status.
2. If loads or sources aren't set up, stop only when the next needed step requires them. A
   published mart can still be made chartable if Cube can read it. If a required build cannot
   run, explain what is missing rather than finding a way around it.
3. For a job with several steps, use one plan in plain words. Mark work that already exists
   done and leave out unrelated steps, including reconnecting or changing refresh settings for
   an already loaded table. Record the model name, draft version, and the run ID of each check
   or build as you go. Ask for a go-ahead where a command requires it, not again in prose.
4. For step 1, look in `source.list` first. Build a connector only for a tool it doesn't have.
   Read the tool's own API docs first. Then see how others read the same tool, for the lists,
   paging, limits, and quirks the docs leave out. With `web.read`, try Airbyte's connector at
   `https://raw.githubusercontent.com/airbytehq/airbyte/master/airbyte-integrations/connectors/source-<tool>/manifest.yaml`
   and dlt's at
   `https://raw.githubusercontent.com/dlt-hub/verified-sources/master/sources/<tool>/__init__.py`,
   with the tool's name in lowercase, hyphens for Airbyte and underscores for dlt. If neither is
   there, go on without them. They are hints and can be wrong: where one disagrees with the tool's
   docs, follow the docs, and let `draft.check` settle it. Write the settings yourself, never copy
   theirs. Watch for rows left out by a default filter, a cursor sent beside other parameters, a
   refused request counted as no rows, and records that change after they are created.
   The person enters the key in the form `source.key.form` shows. Never ask for a key, a token,
   or a password in the chat.
   For Northbeam customer journeys in Google Cloud Storage, look for `northbeam_touchpoints`,
   not the `northbeam` ad performance API. If absent, explain the library needs an upgrade.
   Use its form for the bucket, report prefix and service account. Ask for the first reporting
   day. A missing finished UTC file day is a gap, not zero touches. Don't choose a model or
   break ties when loading.
   Klaviyo normally selects profiles from conversion events. If asked for consent changes
   or profiles without orders, check that `source.list` offers `load_updated_profiles`.
   Explain that it brings in more people's personal data and shows current consent, not
   its history. With approval, pass `settings: { load_updated_profiles: true }` to
   `source.add` or, before any data loads, `source.set`. If unavailable, explain that the
   connector needs an upgrade. Reconnect with the previous choice: a different choice stops
   the load, including recovery of pending data. To correct a wrong choice, use
   `source.remove` then `source.add` with the original choice. Keep the data.
5. After starting a run, say what it is for and end your turn, with the run on the plan.
   Resume when Dipper reports the result. Never poll.
   If the draft is still pending, use `draft.list`, `draft.get`, and `draft.check.get` to
   recover the draft and its check, and verify the version. After a dbt publish, wait for the
   build from the publish result to succeed before using that table in another model or a cube
   preview. If the commit succeeded but the build failed or did not start, say both. Keep the
   saved work, explain the failure, and don't publish or declare it again to restart.
6. Ask in one set for only the business choices not already answered. For example: what one
   row represents, what an ID identifies, how amounts or dates are defined, which fields hold
   personal data (unless `source.tables` marks them with `pii`), which numbers are wanted, and
   who should see them. Ask who owns a new model only if the project doesn't already name an
   owner. Do not guess or ask again at the next layer. If a later check reveals a new decision, ask then.
   A raw table that no library tool cleans, such as a Google Sheets tab, needs a declared
   source and a staging model before the mart. If needed, `source.declare` returns the exact
   expression, staging name, and folder. Use that expression in staging, not in the mart.
   Follow the shape-tables article to check and publish each new model in order.
   For a table a person names, such as a Google Sheets tab or a BigQuery table, ask which
   connection. `source.table.options` lists what the connection could load, with each option's
   settings, such as a spreadsheet's tabs with their IDs: never guess an ID. `source.table.add`
   adds a table to a connection that is on, with those settings.
   For a BigQuery or Snowflake snapshot, ask which fields and rows the person needs before
   loading anything. When `source.list` shows both in `tableTakes`, an example for
   `source.add` under the table name, or for `source.table.add` or `source.table.set`
   in settings, is `{columns: ["id", "price"], row_filter: {column: "kind", equals: "stock"}}`.
   Either is optional. Without columns all fields load, including the filter field. Use
   top-level names, no SQL, and only non-secret text: settings go into Git. These choices
   require replacement snapshots (no `keep_history: true` or window). Set them before loading. If the
   contract lacks them, ask for a Connectors upgrade rather than loading more data.
   Key checks use the listed filter and cannot establish uniqueness outside it.
   A BigQuery or Snowflake table
   with a `window_column` merges rows on its `primary_key`, so before its first load ask what
   one row represents and offer `source.table.key.check`, which counts rows that share a key
   over a few days. The source bills the read. `source.table.data.remove`
   deletes a removed table's rows: use it only when the person asks. Ask whether
   they want the tab's past days kept as daily snapshots, a choice fixed once the tab is added. Offer a
   dbt snapshot of the tab's raw table instead only when they want each row's versions over
   time, the tab has a column that names each row, and it keeps no daily snapshots.
7. Publishing a connector, a table, or anything chartable needs the person's yes, and names the
   draft's version they saw. Dipper asks them. If a publish fails, say what failed from its
   result, and fix that before you ask again.
8. After each step, say in one or two sentences what they now have and what comes next.
   Before asking to publish a new dbt table, summarize what one row represents, its key, any
   caveats, and compact bullets grouped by business concept anchored to one real non-sensitive
   row from this version's check — never Markdown tables, and never personal data, identifiers,
   or invented values presented as observed. Before asking to publish a new cube, let the
   preview card carry the field list and add only what one row represents, non-obvious metric
   or segment rules, and warnings.
9. Finish by asking for one number from the new data with `query.run`, and say whether it looks
   right to them. Then check `freshness.list`. If the new data has no freshness, say so plainly
   and why, from the freshness page.

If the person wants a tool turned off instead, `source.remove` takes its source out, or
`source.pipe.remove` a connector they built, and Dipper asks them first. Once it's off,
`source.data.remove` deletes what it loaded, if they want that gone too. Read remove-a-source
for what stops and what stays. Never tell anyone to edit client.yaml by hand.

What Dipper can't do yet. Say so when it comes up, and don't work around it:

- Clearing out the test areas that test loads and checks leave behind.

Who does what. Developers build every step, and Dipper's support account can too. An admin
manages people, groups, and who sees what, and builds only with the developer role. If the person
can't run a step, say a developer does it, and offer what they can do: watch the runs, read
freshness, and ask about the data once it is in.
