# 0104: Allow quarter-hourly and half-hourly refreshes

Date: 2026-12-23

## Status

Accepted. Amends the lanes and cadences in
[0040](0040-schedule-sources-by-lane.md) and the list of sub-daily cadences in
[0077](0077-pair-source-refreshes-with-described-audit-schedules.md).

## Context

Shopify fills in the current hour's sessions throughout the hour. An hourly
refresh misses those changes until the next tick, but a five-minute refresh
would spend more of the ShopifyQL budget shared by all reports. For loads
such as VeraCore orders, a half-hourly refresh gives clients two reads an
hour instead of four or one.

## Decision

- Move `shopify_sessions` from `hourly` to a new lane, `quarter_hourly`.
  Its fastest `schedule.refresh` is `every_15_minutes`. It also allows
  `every_30_minutes`, `hourly`, `daily` and `weekly`.
- Add `every_30_minutes` as a cadence, not a lane. The `sub_hourly` lane
  (Shopify orders, Google Sheets and VeraCore) allows all the choices above
  plus `every_5_minutes`. The `hourly`, `daily` and `weekly` lanes allow
  neither 15 nor 30 minutes. Client pipes remain `hourly`.

## Consequences

Without explicit calendar rules, Dagster takes the schedule name's CRC32
modulo the interval in minutes as the first minute of each hour. A 30-minute
refresh with offset 7 runs at :07 and :37. Neither cadence accepts `at`.
Explicit rules use their own starts, shifted by `offsetMinutes` if set.
Their minimum spacing comes from the lane, not the chosen cadence.

Both cadences count as faster than daily under 0077. A windowed refresh
therefore keeps its companion daily audit; a snapshot refresh does not gain one.
