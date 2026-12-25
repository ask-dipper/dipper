---
description: Change refreshes, audit timing, pauses and dependencies.
for: schedulers
commands:
  [
    load.schedule,
    load.schedule.preview,
    load.schedule.apply,
    source.set,
  ]
---

## Find the right schedule

For data refreshes use the load scheduler, not a chat routine. A scheduled report
or a notification is a different request. Read `load.list` for the exact connection,
tab, load, schedule, time zone, switches and editable settings. Distinguish the
regular refresh from audits that reread older data. Ask which one if unclear.
A schedule with `switchable` false is changed only where its Dagster is run: say so
and stop. Use `docs.get` with schedules to explain the controls. Describe the chosen command
with `command.describe` before proposing the change.

## Choose the smallest change

Every change but a switch or a first schedule goes through `load.schedule.preview`,
then `load.schedule.apply`.

- **Switch only:** use `load.schedule` for the named schedule. An audit waits while
  its refresh is off; changing the refresh does not flip audit switches. Off doesn't
  cancel queued or running work. Never remove a source to pause refreshes.
- **First schedule:** check firstSchedule or `source.list` for supported cadences.
  Use `source.set` with `schedule: { refresh }` only for a source that's on but has no
  schedule. The new schedule starts off. Enable it separately only when requested. If
  every tab has its own override, a new connection default may affect future tabs only.
- **How often or what time:** give a `cadence`, an `at`, or both for one schedule. A
  time of day needs a daily or weekly refresh, or an audit, and is in the schedule's
  time zone. Show the recommendation and any overlap warning. Faster than daily
  removes a fixed refresh time. Moving to daily or weekly removes the daily audit's
  settings. A tab-specific change overrides its inherited timing.
- **Windows, pauses, skips, dependencies or a batch:** use the same command.
  Include one change per schedule, including audits for a whole-load pause.
  Keep at least one audit window enabled or reset to the preset. Use a timed
  pause instead of removing every audit start.
  Custom timing replaces existing settings: preserve holds and exceptions. Split overnight
  windows at midnight. The end is exclusive. Respect the minimum gap across windows.
  For undo give undo: latest instead of changes. Review the result before applying.

## Check the real start times

Show each schedule's before and after, next local starts, time zone, warnings and
anything left off. Across daylight saving changes, use the preview. Custom windows
skip missing times and use the later occurrence of a repeated time. Daily or weekly
presets can move to the end of a gap. Faster presets keep their interval.
For a skip, allow more than a minute for reload. Missed starts aren't replayed.

For After loads, select inputs in the same scheduler location. Each input's latest
regular run must succeed that day in the receiving time zone. History, repairs and
audits don't count. It starts at most once that day and still respects minimum spacing.

## Apply and verify

For a batch of timing changes submit the exact reviewed request and version to
`load.schedule.apply` once for confirmation. If stale, preview again and review
the differences. Check the returned state and reread `load.list`. Timing changes
don't switch schedules on, start a load or cancel one. If recovery is unconfirmed,
name the schedules still in doubt and inspect their state before retrying.
