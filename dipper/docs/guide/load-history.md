---
title: Load history for missing days
for: developers
commands: [load.list, load.start, load.history, load.history.extend, load.history.preview, load.history.start, load.history.cancel, run.list, run.get, settings.get, settings.set]
---

# Load history for missing days

When you connect a tool, Dipper starts collecting from now. It doesn’t fetch
your past automatically, because two years of orders can take hours to load.
A **history load** fills in the days you choose, so you can compare this
November with last November.

This applies to sources that store data one day at a time, such as orders. You
can see exactly which days are in and which are missing.

**Who can do this:** Everyone can see which days have loaded. Developers can move the start date
earlier, load missing days and cancel a history load.

## Load the missing days

1. Open **Data health** from your account menu, scroll to **Loads** and choose
   **History** beside the load’s name. You’ll see the first and last dates,
   which days are already loaded and any gaps.
2. If you need data from before the current start date, choose **Extend
   history…** (or ask Dipper to move the start date earlier). Check the date
   before you save it — saving only widens the range and doesn’t load anything
   yet. Dagster takes up to half a minute to check the new date, and you can
   load the new days once it has. A connector your team built keeps its first
   day in its own settings, so [change it there](build-a-connector.md).
   In chat, you can ask for both at once. Dipper asks one question with the new
   date and the days to load, and loads nothing if the date can’t be saved.
3. Under **Load history**, set the first and last days you want. Dipper shows
   how many days that covers and roughly how many runs it will take, skipping
   days already loaded unless you ask to reload them. Check those numbers, then
   choose the **Load** button to start.
4. Let it work. Each run loads a few days and [waits its turn](runs-and-the-queue.md)
   in the queue. Follow progress in **History** or in the chat that started it.
   If you need to stop partway, choose **Cancel this history load…** and confirm
   with **Cancel history load**.
5. For a brand-new source, finish with [a regular load](load-data.md). That
   brings the rest of its tables up to date.

## While a history load runs

The past days go into the same warehouse tables the source already uses.
A new start date is saved in your workspace’s settings.

If only some tables are missing days, Dipper Connectors skips each table that already has
the whole range. A table missing even one day is read for all the days being loaded.
If you ask to reload, Dipper reads every table kept by day.

While a history load runs, the source’s scheduled refreshes are skipped. They
resume when it ends. If you cancel, the days that finished stay loaded.

## Include older days in reports

Some reporting tables only check recent days when they update. They can miss
older orders even after a successful load. Before loading history, ask Dipper
whether your workspace offers a full refresh after history loads. It’s off
by default. It works when **Build models** runs automatically after loads.

**Warning:** A full refresh can cost more and replace tables. Protect standard
incremental tables that store irreplaceable rows with `full_refresh: false`.
For other incremental or custom models, verify that every row can be recreated
before setting `meta: {history_rebuildable: true}` on each model. Dipper checks
these settings before building, not whether the rows can actually be recreated.
If unsure, leave full refresh off. Otherwise ask Dipper to turn it on.

Look for **Build models** in **Data health**. Only a successful history load
or a late successful retry of one can request a full refresh. If you stop the
load or some days fail, a regular build can still run and miss older rows.
Recording copied history alone starts no build. Check a total for an older day.

## Troubleshooting

- **There’s no History button.** Some sources fetch everything on every run, so
  they have no separate past days to load. Run a [regular load](load-data.md).
- **Load history won’t start.** A source can have only one history load at
  a time. Wait for the current one or cancel it.
- **Build models failed or was canceled.** Check the run and fix the cause.
  Regular builds, including **Run now**, do not retry a full refresh. If older
  totals are still missing, review the source, cost and dates before requesting
  another history load in **History**. Reload days only if safe. If the source
  can no longer return those rows, do not reload them.
- **Some days failed.** Look at the gaps in **History** and request just that
  range again.
- **The oldest days never arrive.** A tool can only hand over what it still
  keeps. Some keep only a year or two of detail.
