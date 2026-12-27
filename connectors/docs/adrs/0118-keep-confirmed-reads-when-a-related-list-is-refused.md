# 0118: Keep confirmed reads when a related list is refused

Date: 2026-12-26

## Status

Proposed. Extends [0058](0058-sources-are-orchestrator-agnostic.md) for live
refreshes. Keeps [0041](0041-publish-source-coverage-from-ingestion.md)'s
requirement that every part of a source be complete through its claim.

## Context

A warehouse may confirm every order assigned in a period but refuse to
list the orders still waiting for assignment. Treating that refusal as
zero hides open orders. Retrying the whole read can stall unrelated tables
through a long quiet stretch. Shipping details also need the current list:
a package can arrive before we know enough about its order.

## Decision

Keep one load entry point. A consumer can pass a refresh window in place
of the usual pair of bounds. Only then may the source check a prerequisite
once for the selected tables, withhold a dependent table and save the
confirmed reads. The consumer may also supply an earlier limit for a
covering read. The source never chooses a lookback, keeps progress or
receives schedule tags.

The reference consumer grants this to original refresh runs only. If a
source withholds a table or cannot confirm a current list:

- Record only the tables written. Keep a confirmed dated read separate
  from an unknown current list, which has no count or coverage claim.
- Fail the run without retrying the step in place or publishing coverage.
  The next refresh still needs the withheld table from its last good read.
- A wider request can confirm the original period. Record its actual
  bounds and counts separately. It cannot confer progress on earlier days.

Plain windows, including history loads, still require all requested reads.
An unrecognized error fails the load.

## Consequences

An operator may see successful table materializations in a failed run.
They show which reads survived. A consumer that triggers a build only
after success will wait for a later successful run. The cost of checking
a prerequisite before extraction is one extra list request when the
consumer asks only for a dependent table. VeraCore uses the same response
for both tables when it reads them together.
