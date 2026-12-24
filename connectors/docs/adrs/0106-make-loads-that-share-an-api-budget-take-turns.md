# 0106: Make loads that share an API budget take turns

Date: 2026-12-24

## Status

Accepted. Records a queue limit that both Dagster instances have had since
2026-12-01. Amends
[0057](0057-run-loads-of-different-sources-together-where-the-warehouse-allows.md)
and [0059](0059-run-ducklake-loads-together.md), which say a load starts at
once unless a run of the same dataset is going or three work runs already are.

## Context

The `analytics/exclusive-resource` tag keeps two runs off one dataset (0057).
Some sources load different datasets from one upstream quota: every ShopifyQL
report spends the shop's ShopifyQL budget, whose size Shopify does not publish,
and the four Meta Ads sources spend one ad account's rate limit. Run together,
they would compete for that quota.

The limit was added for the ShopifyQL reports and then used for Meta Ads. No
ADR named it, so 0057 and 0059 told a person asking why such a load was queued
that it should have started.

## Decision

- **Loads that share a quota carry the same `analytics/api-budget` tag**, and
  the run queue starts one run per value at a time, whatever datasets they
  write. `deploy/dagster/instance.yaml` sets the limit for every instance.
- **A source names its budget in its ingestion declaration**, as `api_budget`.
  Name one when several sources draw on one upstream quota. A source with a
  quota of its own needs none: its dataset tag already gives it one run at a
  time.
- **The declarations are the list.** On 2026-12-24 the budgets are `shopifyql`,
  for the eight ShopifyQL reports, and `meta-ads`, for the four Meta Ads
  sources. The other Shopify sources name none.

## Consequences

- A load can wait while the queue has room and its dataset is free. Look for a
  run with the same `analytics/api-budget` value.
- A long run of one source holds back every other source that shares its
  budget until it ends.
- The tag limits runs, not requests: each source still handles throttling
  itself.
- A run or backfill started from an asset runs in Dagster's own job, which
  carries no job tags
  ([0102](0102-retry-a-run-only-where-its-job-opts-in.md)), so this limit does
  not hold it.
- `packages/ingestion/tests/test_source_contract.py` pins which jobs carry a
  budget, and `deploy/dagster/check-concurrency.py` tests the limit on each
  instance.
