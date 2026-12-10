---
title: Schedules
for: developers
commands: [load.schedule, load.cadence.preview, load.cadence.set, load.time.set, source.schedule.add]
---

# Schedules

## What you get

Data that refreshes by itself.

## Who can do it

Developers, from the chat or the Data health page. Everyone can see whether a schedule is on.

## Steps

- **Switch it on or off** with `load.schedule`. Every schedule starts off, so nothing runs by
  itself until someone switches it on. Paired daily or weekly audit schedules switch on and off
  alongside their refresh schedule.
- **Change how often** with `load.cadence.preview`, then `load.cadence.set`: every 5 or 15
  minutes, hourly, daily, or weekly. Each tool has a fastest speed it allows. On the Data health
  page a star marks the speed Dipper recommends for a standard connector, and an alert marks
  faster ones, where a run may still be going when the next is due. Moving an enabled
  source faster than daily also switches on any companion daily or weekly audit schedule once
  loaded.
- **Change the time of day** a daily or weekly schedule (including daily or weekly audits) runs
  with `load.time.set`, such as `00:00` for midnight. The time is in the schedule's time zone;
  Dipper converts one you give in another. Moving a load faster than daily drops its refresh time
  setting; moving back to `daily` or `weekly` drops any `audits.daily` time override.
- **Give a load its first schedule** with `source.schedule.add`, when it has none.

If Data health lists a separate load for each spreadsheet tab, each tab starts with its connection’s schedule. Change a tab’s time or cadence to give just that tab its own schedule. Its other tabs keep theirs. If all tabs already have schedules of their own, a first connection schedule sets the default for future tabs.

## What changes and where

- On and off is remembered by the service that runs the loads. No file changes.
- How often, and the time of day, are values in `client.yaml` in your brand's repo, saved under
  your name.

## If it goes wrong

- **"Not scheduled" beside the table build.** The build has no schedule of its own. It runs after
  each load.
- **The change didn't take.** If the new setting can't be loaded, Dipper puts the old one back and
  says why.
