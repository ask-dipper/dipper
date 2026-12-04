---
title: Runs and the queue
for: everyone
commands: [run.list, run.get, run.wait, run.history, run.logs, run.cancel, dagster.job.list, dagster.sensor.list, dagster.asset.list]
---

# Runs and the queue

## What you get

A clear answer to "what is running?" and "why is mine waiting?".

## Who can do it

Everyone can see runs. Developers read a run's log and cancel a run.

## Steps

A load, a test load, a table build, and a check of a draft table are each a **run**. Runs wait
their turn, and often only one or two go at once.

On **Data health → Runs**, choose **1 hour** for a closer look at recent runs.
Each history load lists its running and queued batches together.
Open the row to select an individual batch and see its details. To see how many days have
loaded, open **History** under the load in the **Loads** table. In that table, point at a last
run marked **Failed**, or move to it with Tab, to see why it failed.

- `run.list` shows what is running and what is waiting, in order, with why each waits.
- `run.wait` waits for one run to end. Dipper's chat doesn't need it: Dipper says in the
  conversation when a run the agent started ends.
- `run.history` shows the last day's runs.
- `run.logs` shows what a run did, or the error it stopped on.
- `run.get` shows why a run failed and what it reported, such as how many rows it loaded.
- `dagster.job.list`, `dagster.sensor.list`, and `dagster.asset.list` show developers every job, what
  starts it, and what it builds, so nobody has to open the loading service to look.
- `run.cancel` stops a run. A waiting run never starts. A running one stops where it is, and what
  it had loaded stays.

## What changes and where

Nothing, unless a run is cancelled.

## If it goes wrong

- **Queued for a long time.** A long load is probably ahead of it. `run.list` names it and gives a
  rough wait. A queued run is healthy.
- **The wait can't be guessed.** Dipper guesses from how long each job took last time. A job that
  has never finished has no guess.
