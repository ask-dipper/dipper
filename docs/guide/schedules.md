---
title: Schedules
for: developers
commands: [load.list, load.schedule, load.schedule.preview, load.schedule.apply, load.cadence.preview, load.cadence.set, load.time.set, source.schedule.add, run.cancel]
---

# Schedules

## What you get

Decide when data should refresh. Ask in chat or use **Data health → Loads**. The schedule
keeps working when the chat is closed.

## Who can do it

Developers change schedules. Everyone can see when a load runs and whether it is on.

## Steps

- **Turn one schedule on or off.** Open its frequency in the table or ask in chat
  (`load.schedule`). The refresh and each audit have separate switches. An audit checks
  older data for corrections. It waits while its refresh is off. Switching the refresh back
  on doesn't restart an audit you turned off. Queued and running work continues unless you
  cancel that run separately (`run.cancel`).
- **Pick a regular frequency.** Choose a preset in the table or use `load.cadence.preview`
  then `load.cadence.set`. A star marks the recommended speed for a library connector.
  Faster runs can overlap. For daily or weekly runs, including audits, ask to set a time
  like 06:30 (`load.time.set`). Moving faster than daily removes the regular refresh time.
  Moving to daily or weekly removes the separate daily audit and its time.
- **Choose your own times.** Open **Advanced schedule** on a row or **Manage schedules**
  above the table. For example, start at 00:17 every four hours on weekdays. Add a second
  window for weekends. Windows start at the time you enter and stop before the end time.
  Split overnight hours at midnight. Turn off a window to keep it for later, or remove it.
  Removing the last window leaves no scheduled starts. It doesn’t remove the source.
  Choose a time zone and list any dates to skip. A monthly run on the 31st skips shorter
  months. The first weekday means Monday to Friday, not a holiday calendar.
- **Pause or skip.** Select the schedules, including audits if you want everything to wait.
  Apply **Skip the next start** more than a minute before the start so the scheduler
  has time to reload. Or pause until a local date and time and resume early if needed.
  **Run now** starts the current refresh, not a separate repair of older data. You
  can also run an audit while its refresh is off. Neither action ends a pause or
  turns a schedule on.
  Missed starts don't run again. Loads that track days catch up over later runs, but a
  past snapshot can't be recreated.
- **Coordinate loads.** Shift several schedules by the same number of minutes or stagger
  them. Or choose **After loads** instead of fixed times. Choose inputs from the same
  scheduler location as the receiving load. Each input's latest regular run
  must succeed that day in the receiving schedule's time zone. An audit can wait for
  its own refresh. Audits, repairs and history loads don't count as inputs. A retry
  won't start the receiving schedule twice that day. If yesterday’s run started just
  before midnight, the schedule still waits for the source’s minimum interval.
- **Review and apply.** Check the changes, upcoming local starts and warnings before
  applying once. Custom windows skip missing times when clocks go forward and use the
  second occurrence when clocks go back. Without a custom schedule, a daily or weekly
  preset can run at the end of a clock gap. In chat, Dipper reads `load.list`, previews the changes with
  `load.schedule.preview`, then uses that preview's version with `load.schedule.apply`.
- **Change your mind.** Open **Manage schedules** with nothing selected and choose
  **Undo last change** to review reversing the last batch. Or choose **Restore regular
  timing** on selected schedules to remove their custom timing, exceptions and pauses.
- **Add the first schedule.** On an eligible source, choose **Add schedule** and a frequency,
  or ask in chat (`source.schedule.add`). Its new refresh starts off. A connection's first
  schedule applies to all tabs without their own schedules. Edit a tab to give it its own
  timing without changing other tabs.

## What changes and where

Dagster remembers the switches. Dipper saves timing changes in your brand's `client.yaml`
under your name. One batch makes one commit. Dipper checks each schedule after reloading.

## If it goes wrong

- **No advanced controls.** The connected load service must offer editable calendars.
  An externally managed schedule may only offer an on/off switch.
- **Too frequent.** Each source has a shortest allowed gap between runs. It applies across
  all enabled windows together, even over midnight. Space the starts farther apart.
- **A preset is unavailable.** Edit the custom timing instead, or reset it first.
- **Someone made another edit.** Save any pending changes to `client.yaml` separately,
  then review the current settings again. Undo never replaces a newer edit to the file.
- **A change didn't take.** Dipper tries to restore the whole batch and tells you if it
  can't confirm the result. Check Data health before trying again.
