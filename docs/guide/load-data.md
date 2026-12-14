---
title: Load data
for: developers
commands: [load.list, load.start, load.history, run.wait, run.logs, run.list, warehouse.get]
---

# Load data

A **load** copies new data from a connected tool into your warehouse. Schedules
normally do this for you. You start one by hand when you’ve just connected
a tool, when you’ve changed something and want to test it, or when you need
today’s orders now instead of at the next scheduled refresh.

**Who can do this:** Developers start loads. Everyone can see the list of loads, how each one last
went and which past days are in.

## Start a load

1. Open **Data health → Loads** and find the source. Check the refresh and each
   audit separately — a successful refresh doesn’t fix a failed weekly audit.
   Select any failed run to see why it stopped. Or ask: “Where do Shopify orders
   load, and when did we last get new ones?”
2. Decide whether you need history first. Some sources store their data one
   day at a time. For those, a regular load only catches up on recent days. If
   the source is new, or more than about a week behind, [load its history](load-history.md)
   before you go on.
3. Ask Dipper to run the load once, for example “Run the Shopify orders load
   now.” It carries on from where the last run stopped, so you don’t pick dates.
4. Stay in the conversation. Dipper tells you when the run ends and how it
   went. Check the result in [Data health](runs-and-the-queue.md).

With raw data in, the next steps are usually to [schedule the refresh](schedules.md)
and [shape the tables](shape-tables.md) into something reports can use.

## What a load changes

A load adds and updates rows in your warehouse. It doesn’t change the schedule,
your metric definitions or any dashboard.

Loading never deletes old data. Removing old rows is a separate, permanent
operation: see [Trim older data from a source](trim-history.md).

## Troubleshooting

- **It finished in seconds with no rows.** Either nothing was new, or the
  source’s start date is in the future. Ask Dipper what the run’s log says it
  read.
- **Earlier dates are missing.** That’s a job for a [history load](load-history.md).
- **You can’t find the load.** The **Loads** table lists only loads you can
  start by hand. Other work, such as table builds, appears under **Runs**.
- **The load failed.** [Troubleshoot the run](when-something-goes-wrong.md).
