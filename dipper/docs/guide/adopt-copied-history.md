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

1. Open **Data health** from your account menu, scroll to **Loads** and choose **History** beside
   the load. Choose **Record copied history**.
2. Choose the first day and the last full day copied. If the copy holds some days between them only
   in part, choose **Leave out days** and add them. Those days have rows, so Dipper can’t spot them:
   look for failed or interrupted loads in the other pipeline’s run records.
3. Choose **Check the copy**. Dipper checks each table’s columns, types, keys and nested rows. It
   changes nothing. Keep **History** open until you’ve recorded the days. If you close it, you have
   to check again.
4. Compare each table’s row count with the original table’s, nested tables too. Dipper sees only the
   copy, so it can’t tell that rows are missing. Matching counts can still hide different rows, so
   compare the tables’ keys too: `_dlt_id` for a nested table.
5. Read the days with no rows. Some are quiet days. Others are days the other pipeline missed.
   Choose the missed ones, then **Leave these out and check again**.
6. If Dipper lists something it couldn’t check, compare it by hand before you confirm it.
   **Days** means you look for missing days yourself. **Columns** means you compare the copy’s
   columns with those of a new load.
7. If the copy lacks some nested tables, check that the other pipeline never had rows for them, and
   confirm it.
8. Choose **Record … as loaded** within 15 minutes of the check. Dipper checks the tables again.
   If the row counts, empty days, missing tables or checks it couldn’t make have changed, it records
   nothing. Closing **History** doesn’t stop the recording. Open it again once the run ends to see
   the recorded days.

In chat, ask Dipper to record the history you copied. It checks the copy, shows you what it found,
and asks before it records anything. You can also name only some of the source’s tables there. One
load reads all of a source’s tables, though, and can refuse to start until the others have those days
too. If the copy lacks them, a history load reads every table for those days again.

**Warning:** Loads skip a recorded day. If you record a day the copy doesn’t hold in full, its
missing rows stay missing until you load that day again.

## Afterwards

1. [Load the days you left out](load-history.md).
2. Start the load. It goes on from the last recorded day.
3. Once it succeeds, turn on its [schedule](schedules.md).

## Troubleshooting

- **There’s no Record copied history button.** Only built-in sources that load by day can record
  copied history. For a connector your team built, [load the days](load-history.md) instead. A
  source read in full each time has no days to record. If a built-in source loads by day and you
  still don’t see the button as a Developer, ask whoever hosts your workspace to check the Dipper
  Connectors version.
- **A table lacks a column.** The other pipeline never loaded it. If your source’s old rows can go
  without it, ask whoever runs the warehouse to add it to the copy, then check again. Never do that
  for a column whose name starts with `_dlt_`. Otherwise [load the history](load-history.md) from the
  source instead. That reads every table: Dipper can’t load one table’s history alone.
- **Dipper couldn’t read the whole report.** Run the check again.
- **Dipper couldn’t read how many days each table gained.** This can happen after recording years of
  history. The days are recorded, so don’t record them again. **History** shows them as loaded.
- **Recording may have started.** Dipper asked for it and got no clear answer. Look for a
  **Record copied history** run under **Runs** in Data health. If there is one, wait for it to end, then
  open **History** to see the recorded days. If there is none, check the copy again.
- **The run stopped partway.** Some days may be recorded. Check the copy and record it again.
  Days already recorded are skipped.
