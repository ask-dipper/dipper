---
title: Load data
for: developers
commands: [load.list, load.start, load.history, run.wait, run.logs, run.list, warehouse.get, lake.move.preview, lake.move.start]
---

# Load data

A **load** copies new data from a connected tool into your warehouse. Schedules
normally do this for you. You start one by hand when you’ve just connected
a tool, when you’ve changed something and want to test it, or when you need
today’s orders now instead of at the next scheduled refresh.

**Who can do this:** Developers start loads. Everyone can see the list of loads, how each one last
went and which past days are in.

## Start a load

1. Open **Data health** from your account menu, scroll to **Loads** and find
   the source. Check the refresh and each audit separately — a successful
   refresh doesn’t fix a failed weekly audit. Select any failed run to see why
   it stopped, or ask in chat: “Where do Shopify orders load, and when did we
   last get new ones?”
2. Decide whether you need history first. Some sources store their data one
   day at a time, and for those a regular load only catches up on recent days.
   If the source is new, or more than about a week behind,
   [load its history](load-history.md) first.
3. Start the load. Choose **Run now** on that row in **Loads**, or ask Dipper in
   chat: “Run the Shopify orders load now.” It picks up from where the last run
   stopped, so you don’t need to choose dates.
4. If you started it from chat, stay in the conversation — Dipper lets you know
   when the run ends and how it went. You can also watch progress in
   [Data health](runs-and-the-queue.md).

With raw data in, the next steps are usually to [schedule the refresh](schedules.md)
and [shape the tables](shape-tables.md) into something reports can use.

## What a load changes

A load adds and updates rows in your warehouse. It doesn’t change the schedule,
your metric definitions or any dashboard.

Loading never deletes old data. Removing old rows is a separate, permanent
operation: see [Trim older data from a source](trim-history.md).

## Prepare a copy of the lake

If your workspace uses DuckLake and your host has set up moves, ask in chat
“Prepare a copy of the lake in the bucket” or “Prepare a rollback to disk.”
Wait for other moves and loads to finish. Check the destination in the preview
and confirm within 15 minutes. If the preview expires, ask for a new one.

Watch the copy in **Runs**. When it succeeds, the files have been copied and
checked. Your reports still use the original lake. Arrange the switch with
your host. They pause new work and hold writes until readers have switched
and been checked. A rollback to disk includes retained changes since the
switch to the bucket.

## Troubleshooting

- **It finished in seconds with no rows.** Either nothing was new, or the
  source’s start date is in the future. Ask Dipper what the run’s log says it
  read.
- **Earlier dates are missing.** That’s a job for a [history load](load-history.md).
- **You can’t find the load.** The **Loads** table lists only loads you can
  start by hand. Other work, such as table builds, appears under **Runs**.
- **The load failed.** [Troubleshoot the run](when-something-goes-wrong.md).
