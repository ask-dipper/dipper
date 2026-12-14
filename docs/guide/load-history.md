---
title: Load history for missing days
for: developers
commands: [load.list, load.history, load.history.extend, load.history.start, load.history.cancel, run.list, run.get]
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

1. Open **Data health → Loads** and choose **History** under the load’s name.
   You’ll see the first and last dates, the days already loaded and any gaps.
2. If you need data from before the current start date, choose **Extend
   history**, or ask Dipper to move the start date earlier. Check the date
   before you save it. Saving only moves the date. It doesn’t load anything.
3. Choose **Load history** and set the first and last days. Dipper shows how
   many days that is and how many runs it will take. Read those numbers, then
   confirm. Days that are already loaded are skipped unless you ask to load
   them again.
4. Let it work. Each run loads a few days and [waits its turn](runs-and-the-queue.md)
   with everything else. Follow progress in **History** or in the chat that
   started it. Choose **Cancel** if you need to stop.
5. For a brand-new source, finish with [a regular load](load-data.md). That
   brings the rest of its tables up to date.

## While a history load runs

The past days go into the same warehouse tables the source already uses, so
existing reports pick them up. A new start date is saved in your workspace’s
settings.

While a history load runs, the source’s scheduled refreshes are skipped. They
resume when it ends. If you cancel, the days that finished stay loaded.

## Troubleshooting

- **There’s no History button.** Some sources fetch everything on every run, so
  they have no separate past days to load. Run a [regular load](load-data.md).
- **Load history won’t start.** A source can have only one history load at
  a time. Wait for the current one or cancel it.
- **Some days failed.** Look at the gaps in **History** and request just that
  range again.
- **The oldest days never arrive.** A tool can only hand over what it still
  keeps. Some keep only a year or two of detail.
