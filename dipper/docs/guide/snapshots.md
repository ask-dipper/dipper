---
title: Track changes to a row
for: developers
commands: [dbt.snapshot.draft, dbt.snapshot.get, dbt.snapshot.edit, dbt.snapshot.remove, draft.check, draft.check.get, draft.preview, draft.publish, run.wait]
---

# Track changes to a row

Most tools only tell you how things are now. Shopify knows a product’s current
price, not what it was in March. If you want to ask “What was our margin
before the price change?”, something has to remember the old value.

A **snapshot** does that. It watches the columns you choose and saves a new
version of a record each time one of them changes, with the dates each version
applied.

**Who can do this:** Developers create and edit snapshots. The table needs a column that identifies
one record, such as a product ID.

## Set up a snapshot

1. [Find or build a table](shape-tables.md) with one row per record. If the
   data comes from a [Google Sheets tab](google-sheets.md), use a tab that
   doesn’t keep daily copies.
2. Tell Dipper what to track and which changes matter:

   > Keep a history of Products by product ID. Save a new version whenever
   > the category or price changes.

   Watch only the columns you care about. Watching everything creates a new
   version every time a stock count ticks down.
3. Check the draft, including the column descriptions carried over from the
   original table. Review the test results and the preview, then publish.
4. After the next build, look at the snapshot and confirm the records you
   expected are there.

To watch different columns later, ask for that change, then check, preview and
publish as before.

## How history is recorded

History begins with the first build after you publish. There’s no way to
recover changes from before that, so set a snapshot up before you need it.

A change is dated when a build notices it, not when someone made it. If builds
run nightly, a price changed at 9 am is recorded that night, and two changes in
one day show up as one.

**Warning:** Removing a snapshot deletes its history for good. Before you confirm, check
the start date and row count so you know what you’re giving up.

## Troubleshooting

- **You need versions from before the snapshot existed.** A snapshot can’t
  rebuild them. Check whether the tool itself keeps a change log.
- **Dipper won’t edit the snapshot.** Dipper can change watched columns on any
  snapshot it created, and on older hand-written SQL snapshots that live in
  their own file and list those columns explicitly. You can’t change a
  snapshot’s unique key or source query after publishing — create a new snapshot
  under a different name instead.
