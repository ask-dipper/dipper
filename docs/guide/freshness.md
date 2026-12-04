---
title: Freshness
for: everyone
commands: [freshness.list]
---

# Freshness

## What you get

Every answer and app says how up to date its data is, as "As of" with a time.

## Who can do it

Everyone can read it, with `freshness.list` or on the Data health page.

## Steps

Nothing to do when it works. Each load records the time up to which its data is complete, and
Dipper shows the oldest of those among the tools an answer reads.

## What changes and where

Nothing.

## If it goes wrong

- **No "As of" anywhere.** Freshness shows only after a scheduled refresh has read rows. A first
  load of history doesn't record it. Switch the schedule on and let it run once.
- **Still nothing.** The table or chart you asked about may not say which tool its data comes
  from. A developer can ask Dipper to set the sources of that cube, such as `shopify.orders`.
  Dipper then adds the small piece that exposes freshness by itself.
- **Data from a connector you built.** It doesn't report freshness yet.
