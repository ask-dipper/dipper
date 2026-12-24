# 0100: Keep audit starts on custom calendars

Date: 2026-12-23

## Status

Accepted. Amends [0040](0040-schedule-sources-by-lane.md),
[0063](0063-let-a-client-name-the-time-of-day-a-daily-load-runs.md),
[0077](0077-pair-source-refreshes-with-described-audit-schedules.md) and
[0088](0088-turn-audit-schedules-on-with-their-refresh.md).

## Context

A lane limits how often a load may run. It cannot express business hours in
another zone, a monthly close or waiting for another load to finish. Clients
need those choices without changing what the source reads. But a running
schedule with no starts defeats the purpose of turning audits on with the
refresh: late changes and deletions can go unnoticed indefinitely.

## Decision

Let a client set a `calendar` on a refresh or separately on each companion
`audit` slot in `client.yaml`. Keep the job, table selection, reporting dates
and Dagster switches unchanged. An audit still waits while its refresh is off.

- Use the preset cadence and `at` unless explicit windows or a dependency
  replace them. Sunday is a weekly default, not a fixed day. `zone` may name
  an IANA zone for this clock instead of the reporting zone.
- Combine enabled windows, counting identical starts once. Each starts once
  or repeats before its exclusive end, optionally on ISO `weekdays` or a
  `monthDay` (including `firstWeekday`). Skip missing dates and local times;
  use the later instant for repeated times. `offsetMinutes` moves the pattern
  across days. Check spacing across the combined starts against the refresh
  lane or the audit slot's daily or weekly interval.
- Instead of windows, `after` waits for the latest regular run of each named
  load to succeed on that local day. Start at most once that day and respect
  minimum spacing. Only schedules allowing daily or faster starts qualify.
- Skip excluded local dates after shifting. `pauseUntil` skips starts before
  a UTC instant without changing a switch. The pause expires automatically;
  missed starts do not replay.
- For a governed source's `schedule.audits.daily` or `.weekly`, reject
  `calendar.rules: []` and lists with every window disabled. When `rules`
  is absent the preset or dependency still supplies starts. Refreshes may
  remove all starts. A client's own pipes have no governed audit obligation
  and remain exempt from this restriction.

## Consequences

Before upgrading, restore the preset or enable a window on any affected audit.
A temporary pause remains possible without someone remembering to restart it.
This check rules out an empty timetable, not every long delay. `pauseUntil`
can be years away, up to 366 excluded dates can cover years of monthly starts,
and an `after` input may never succeed. A deadline would require a freshness
policy beyond lane spacing, change existing pauses and still could not ensure
upstream success. We add no such limit or automatic fallback run.

Reject the whole invalid file rather than silently restoring a preset or
running only part of the configuration. A fallback might make unexpected
requests, and different services must agree about which sources are enabled.
Check the candidate version against `client.yaml` before replacing the live
location. Raw `docker compose` commands and manual deployments bypass
this preflight. A check at restart cannot protect a live `nightly` tag
already replaced by a separate release build.

A schedule editor needs that location's schedule paths, permissions
and reload confirmation to repair an old calendar safely. If an upgrade
bypassed the check and the location cannot load, restore the previous version,
repair the calendar and check again rather than guessing those permissions.
