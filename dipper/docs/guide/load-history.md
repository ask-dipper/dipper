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

While a history load runs, the source’s scheduled refreshes are skipped. They
resume when it ends. If you cancel, the days that finished stay loaded.

## Include older days in reports

Some reporting tables only check recent days when they update. They can miss
older orders even after a successful load. Before loading history, ask Dipper
whether your workspace offers a full refresh after history loads. It’s off
by default. It works when **Build models** runs automatically after loads.

**Warning:** A full refresh can cost more and replace tables. First check that
your team can recreate the data or has protected tables that keep past
observations. Then ask Dipper to turn on full refresh after history loads.

When a history load ends with at least one successful run, even if you stopped
it, look for **Build models** in **Data health**. Once it finishes, check a
total for one of the older days. Missing days still need to be loaded.

## Troubleshooting

- **There’s no History button.** Some sources fetch everything on every run, so
  they have no separate past days to load. Run a [regular load](load-data.md).
- **Load history won’t start.** A source can have only one history load at
  a time. Wait for the current one or cancel it.
- **Build models failed.** Fix the error shown on the run. If the history
  refresh was incomplete, the next build tries it again. A failed check
  after the older rows reached every incremental table doesn’t repeat the
  refresh. If the retry fails, fix the problem and choose **Run now** beside
  **Build models** in **Data health**.
- **Some days failed.** Look at the gaps in **History** and request just that
  range again.
- **The oldest days never arrive.** A tool can only hand over what it still
  keeps. Some keep only a year or two of detail.
