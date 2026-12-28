---
title: Keep history copied from another pipeline
for: developers
commands: [load.history, load.history.adopt.preview, load.history.adopt.apply, load.history.adopt.status, load.history.start, load.start]
---

# Keep history copied from another pipeline

If another dlt pipeline already loaded a source, you can copy its raw tables into your
warehouse. That saves reading years of history from the source again. Dipper’s load doesn’t know
which days the copy holds, so you check the copy and record its days as loaded.

**Who can do this:** Developers. Whoever runs the warehouse may need to copy the tables for you.

## Before you start

1. [Turn on the source](connect-a-tool.md) with its history start at the first day the copy holds.
   Leave its schedule off.
2. Copy the tables into the source’s raw dataset, as the role that loads it. Dipper doesn’t copy
   them. Don’t copy `_dlt_version` or `_dlt_pipeline_state`, which belong to the other pipeline.
3. Find the last day the copy holds in full. It must have ended, in your reporting time zone,
   before the other pipeline’s last load began.

## Check the copy, then record its days

1. In chat, name the load and the first and last full days you copied. For example:

   > Check the history I copied for Shopify orders from March 1 through March 31, 2025.
   > Leave out March 12 because the old pipeline stopped halfway through that day.

   Check the other pipeline’s run records for failed or interrupted loads. A partial day can
   have rows, so Dipper can’t spot it. Tell Dipper which days to leave out.

2. Dipper checks each table’s columns, types, keys and nested rows without changing anything.
   Compare the reported row counts with the originals, including nested tables. Matching counts
   can hide different rows, so compare the keys too: `_dlt_id` for a nested table.
3. Review the days with no rows. Some are quiet days. If the other pipeline missed any, ask
   Dipper to leave them out and check again.
4. Check anything Dipper couldn’t verify. For **Days**, look for missing days yourself. For
   **Columns**, compare the copy’s columns with those of a new load. If nested tables are
   missing, confirm the other pipeline never had rows for them.
5. Ask Dipper to record the reviewed days and confirm within 15 minutes of the check. Dipper
   checks again and records nothing if the counts, empty days, missing tables or unchecked
   items changed. After the run ends, open **Data health → Loads → History** to see the days.

You can also use the CLI. Start a check with `load.history.adopt.preview`, read the report with
`load.history.adopt.status`, then use `load.history.adopt.apply` with the same dates, tables
and reviewed results. Run the check and record the days as the same developer.

If you recorded only some tables, a day still counts as missing until the others have it
too. Load history for **just the dates you recorded**, without asking to reload. Dipper
skips tables that already have every day in that range. For example, if you copied orders
but not refunds for May, load May on its own to fetch just the refunds. Load June separately
if neither table has June yet.

**Warning:** Loads skip a recorded day. If you record a day the copy doesn’t hold in full, its
missing rows stay missing until you load that day again.

## Afterwards

1. [Load the days you left out](load-history.md).
2. Start the load. It goes on from the last recorded day.
3. Once it succeeds, turn on its [schedule](schedules.md).

## Troubleshooting

- **Dipper can’t record this source’s history.** Only built-in sources that load by day can
  record copied history. For a connector your team built, [load the days](load-history.md)
  instead. A source read in full each time has no days to record. If a built-in source loads
  by day but the job is missing, ask whoever hosts your workspace to check the Dipper
  Connectors version.
- **A table lacks a column.** The other pipeline never loaded it. If your source’s old rows can go
  without it, ask whoever runs the warehouse to add it to the copy, then check again. Never do that
  for a column whose name starts with `_dlt_`. Otherwise [load the history](load-history.md) from the
  source instead. Record the complete tables first so Dipper can skip them.
- **Dipper couldn’t read the whole report.** Run the check again.
- **Dipper couldn’t read how many days each table gained.** This can happen after recording years of
  history. The days are recorded, so don’t record them again. **History** shows them as loaded.
- **Recording may have started.** Dipper asked for it and got no clear answer. Look for a
  **Record copied history** run under **Runs** in Data health. If there is one, wait for it to end, then
  open **History** to see the recorded days. If there is none, check the copy again.
- **The run stopped partway.** Some days may be recorded. Check the copy and record it again.
  Days already recorded are skipped.
