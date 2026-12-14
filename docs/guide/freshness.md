---
title: Freshness
for: everyone
commands: [freshness.list]
---

# Freshness

## What you get

An answer or app shows "As of" when Dipper knows how current its results are.

## Who can do it

Everyone can see the time on a result. Use `freshness.list` to check individual sources.

## Steps

Read the time beside the answer. When a report combines sources, Dipper shows the
earliest time its inputs cover. A source can have newer data that a report does not
include yet. A successful refresh does not mean a weekly check ran.

## What changes and where

Nothing.

## If it goes wrong

- **No "As of".** A developer can check which sources the report names and whether
  the last successful build recorded their times. A load time on its own cannot date
  a report. A saved summary can also have a different build time. Dipper still
  shows the numbers you have permission to see.
- **Data from a connector you built.** It doesn't report freshness yet.
