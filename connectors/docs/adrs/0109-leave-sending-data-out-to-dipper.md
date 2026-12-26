# 0109: Leave sending data out to Dipper

Date: 2026-12-25

## Status

Accepted on 2026-12-25 by the owner. Supersedes
[0035](0035-send-data-to-operational-tools-with-dlt.md).

## Context

[0035](0035-send-data-to-operational-tools-with-dlt.md) planned to send modeled
data to other tools as dlt pipelines run by Dagster. None was built. Dipper now
lets a published function make changes in another tool, with a key saved for
that alone: a person sees the list first, a run stops at a limit, each change is
sent once, and each is recorded. A schedule runs it too.

Two ways to do the same job would need two sets of keys, limits and records.
Loading and sending also differ in what must hold. A load is built to be
repeated, and [0108](0108-let-a-clients-pipes-only-read.md) keeps its keys to
reading. A change must never be repeated by accident.

## Decision

- Dipper Connectors loads data and never sends it. No key kept here can change
  anything in another tool.
- Sending data out is Dipper's. Its functions read what is modeled and make the
  changes.

## Consequences

- One place to allow, limit and look up what was sent.
- A brand that runs Dipper Connectors without Dipper sends data with a tool of
  its own.
- A run makes at most 50 requests. Sending a large table row by row doesn't fit
  that, so it waits for a tool that can't take many rows in one request.
