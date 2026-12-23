---
title: Troubleshoot a run
for: developers
commands: [run.list, run.get, run.logs, source.pipe.get, source.pipe.diagnose, source.pipe.diagnose.get, draft.check.get, warehouse.query, schedule.status, schedule.run, stack.config]
---

# Troubleshoot a run

A run failed, or it’s been waiting all morning. This page takes you from the
symptom to the likely cause and the next thing to try. You don’t have to read
logs yourself — Dipper can read them and explain what they say. Anyone can
[see runs and their status](runs-and-the-queue.md); reading detailed logs,
testing connectors and fixing drafts takes a developer.

## Find the run

Open **Data health** from your account menu and find the run on the **Runs**
timeline. Then jump to the section below that matches what you see.

## A load is waiting

It’s probably in line. Check which run is ahead of it. If that run has been
going far longer than usual, ask Dipper about that one instead.

## A load finished but brought nothing in

Ask “What did the last Shopify orders load read?” There are two ordinary
explanations. There may have been nothing new since the last load. Or the
load’s start date may be in the future, so there’s nothing for it to fetch yet.

## A load failed

1. Open the failed run and see which step stopped.
2. Ask Dipper for the error, including what the tool itself replied. A refusal
   from the tool usually means an expired or wrong access key, or a key without
   permission for that data.
3. If the key is the problem, replace it in the [connection form](connect-a-tool.md).
   Never paste a key into chat.

For a [connector you built](build-a-connector.md), ask Dipper to check its
published settings and run a test load. The test writes to a separate test
area, so your live data and schedule aren’t touched. If a draft connector’s
test fails, check that the tool’s address is on the approved list and that the
key works, then fix the draft and test again.

## A table check failed

When you [reshape a table](shape-tables.md), Dipper checks the draft before you
can publish it. Ask for the check’s results. The usual causes are a missing
description, a mistake in the SQL or a test that some rows failed. For a failed
test, ask which rows failed. A few examples usually point straight at the
problem. Fix the draft and check it again.

## Other problems

- **Dipper says loads or sources aren’t set up.** Data loading isn’t connected
  for your workspace. Ask Dipper which features are set up, then ask whoever hosts it.
- **Alerts, routines, summaries, or Home stopped updating.** Ask Dipper whether its schedules are
  running. It says when each last ran, its last error, and whether it’s late, and can run one now.
- **A source you just added disappeared.** If the loading service can’t read
  a new source, Dipper undoes the addition. Fix the problem it reported, then
  add the source again.
- **The run succeeded but a chart has no As of time.** [Check freshness](freshness.md)
  separately.
- **You’re told a developer is required.** Ask a developer to make the change,
  or ask an admin to review [your role](access.md).
