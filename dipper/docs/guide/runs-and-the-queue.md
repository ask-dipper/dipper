---
title: Runs and the queue
for: everyone
commands: [run.list, run.get, run.wait, run.history, run.logs, run.cancel, dagster.job.list, dagster.sensor.list, dagster.asset.list]
---

# Runs and the queue

Behind every number, Dipper is doing work on a schedule: fetching new orders
from Shopify, rebuilding the tables your charts read, testing a change. Each
piece of that work is a **run**. Data health shows which runs are going, which
are waiting and which failed, so when a dashboard looks behind you can see why.

**Who can do this:** Everyone can see runs and how each one ended. Developers can also read a run’s
detailed log and cancel a run.

## See what’s running

1. Open **Data health** from your account menu. The **Runs** timeline sits at
   the top of the page, with **Loads** below it.
2. Read the timeline. Runs take turns — often only one or two go at once — so a
   run marked **Queued** is simply waiting in line. Nothing is wrong with it.
   To zoom in on recent activity, choose **1 hour**.
3. Click any bar on the timeline for details: when the run started, how long it
   took and what it did.
4. Scroll down to **Loads** to check each source’s last run. If one says
   **Failed**, hover over it (or focus it with Tab) to read why.

A load that’s filling in past data, such as two years of old orders, works in
batches. Its row groups the running and waiting batches together. Open the row
to pick out one batch, or choose **History** under the load to see how many
days have arrived so far.

You can also ask. Open **Ask** and try:

- “What’s ahead of the Shopify orders load, and how long might it take?”
- “Which runs failed in the last day, and what went wrong?”
- “How many rows did that load bring in?”

If you start a run from chat, Dipper tells you in the same conversation when
it finishes.

## Canceling a run

A function you ran in chat is yours to stop: ask Dipper to stop it. Only developers can cancel
any other run — open the run on the timeline, choose **Cancel
this run…** and confirm with **Cancel run**. A waiting run that’s canceled never
starts. A run canceled partway keeps whatever it already loaded; canceling
doesn’t roll that back.

## Troubleshooting

- **A run has been queued for a long time.** See which run is ahead of it before
  you start another. Starting a second one only lengthens the line.
- **There’s no time estimate.** Dipper estimates from how long the job took last
  time. A job that has never finished has no estimate.
- **A run failed.** Ask Dipper what went wrong. A developer can
  [troubleshoot the run](when-something-goes-wrong.md).
- **Runs succeed but a dashboard still looks old.** [Check how fresh the data is](freshness.md).
  A successful run doesn’t always mean the newest data has arrived.
