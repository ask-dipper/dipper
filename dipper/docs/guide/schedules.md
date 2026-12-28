---
title: Schedule a data refresh
for: developers
commands: [load.list, load.schedule, load.schedule.preview, load.schedule.apply, source.set, run.cancel]
---

# Schedule a data refresh

Choose how often each source refreshes: every few minutes for orders during
a sale, once a night for an ad platform that only reports daily. The schedule
keeps working with chat closed. You can still [start a load by hand](load-data.md).

**Who can do this:** Anyone can see whether a schedule is on. Developers change
schedules in **Data health** or by asking in chat.

## Set a schedule

1. Open **Data health** from your account menu, scroll to **Loads** and find
   the source. If it has no schedule, choose **Add schedule** where available
   or ask in chat. A new refresh starts off.
2. Choose how often to refresh. The options depend on the source. A star marks
   the recommended interval. A warning means a refresh could come due before
   the previous one finishes.
3. For a daily or weekly refresh, ask to set the time. Check
   the time zone before you confirm:

   > Refresh orders at 6 am New York time every day. What time is that on our schedule?

4. Review the change and switch the schedule on. Then
   [check when the next run is due](runs-and-the-queue.md).

For [Google Sheets](google-sheets.md), a connection’s first schedule applies to
all tabs without their own schedules. Change one tab’s timing to give it a
schedule of its own without changing the others.

## Choose your own times

In **Data health → Loads**, open **How often** on the schedule and choose
**Custom**. Chat opens with the load and schedule named for you if the message
box is empty. Nothing is sent until you send it. Add the timing, time zone and
any dates to skip. For example:

> Run every four hours starting at 00:17 on weekdays and once at noon on
> weekends, New York time.

To change several schedules, choose **Custom schedule** above the table
and name the loads you want to change.

- Windows include the start time but stop before the end time. Split overnight
  hours at midnight. Disable a window to keep it for later, or remove it.
  Removing the last refresh window leaves no automatic starts. It keeps the
  source. For an audit, keep at least one window enabled or ask Dipper to
  restore regular timing. For a temporary break, ask it to pause or skip starts.
- A monthly run on the 31st skips shorter months. The first weekday means
  Monday to Friday, not a holiday calendar.
- Custom windows skip missing times when clocks go forward and use the second
  occurrence when clocks go back. A daily or weekly preset can run at the end
  of a clock gap, including after a temporary pause. Hourly and more frequent
  presets keep their interval, so they can run twice during a repeated hour.

## Manage audits separately

An **audit** rereads older data to catch changes, such as an order edited
the day after it was placed. Each audit has its own switch and timing.
An enabled audit waits while its refresh is off. Switching the refresh back
on doesn’t restart an audit you turned off.

Going faster than daily removes the fixed refresh time. Going back to daily
or weekly removes the separate daily audit and its time.

## Pause or skip starts

In chat, name the schedules to pause, including audits if you want everything to wait.
Confirm a request to skip the next start more than a minute before the start so the scheduler
has time to reload. Or pause until a local date and time and resume early if
needed. Off schedules stay off.

- Switching off or pausing a schedule doesn’t cancel queued or running work.
  Cancel a specific run separately.
- **Run now** starts the current refresh, not a separate repair of older data.
  You can run an audit while its refresh is off. Neither action ends a pause
  or turns a schedule on.
- Missed starts don’t run again. Loads that track days catch up over later runs,
  but a past snapshot can’t be recreated.

## Coordinate loads

Shift several schedules by the same number of minutes or stagger their starts.
Or ask Dipper to wait for other loads instead of using fixed times. Pick inputs from the same
scheduler location as the receiving load. Each input’s latest regular run must
succeed that day in the receiving schedule’s time zone. An audit can wait for
its own refresh. Audits, repairs and history loads don’t count as inputs.

Retrying an input won’t start the receiving schedule twice that day. If yesterday’s
run started just before midnight, the schedule still waits for the source’s minimum
interval. Table builds that follow loads have a separate automatic trigger. They
show as **After loads** or **Not scheduled** if that trigger is off.

## Review or undo a change

Check each schedule’s old and new timing, upcoming local starts and warnings
before applying once. In chat, Dipper asks you to confirm the whole batch
and checks that the settings still match what you reviewed.

Dipper saves timing changes in `client.yaml` under your name, in one commit
per batch. The loading service remembers the switches. Dipper checks each
schedule after reloading.

Ask Dipper to undo the last schedule change to review reversing the last batch.
Or ask to restore regular timing on specific schedules to remove their custom
timing, exceptions and pauses.

## Troubleshooting

- **No Custom option.** Chat must be available and the loading service must
  offer editable calendars.
  An externally managed schedule may only offer an on/off switch. Some sources
  only load by hand.
- **Too frequent.** The source’s shortest allowed gap applies across all enabled
  windows together, even over midnight. Space the starts farther apart.
- **A preset is unavailable.** Edit the custom timing instead, or reset it first.
- **Someone made another edit.** Save pending changes to `client.yaml` separately,
  then review the current settings again. Undo never replaces a newer edit.
- **Your change didn’t take effect.** Dipper tries to restore the whole batch
  and tells you if it can’t confirm the result. Check Data health before retrying.
- **A refresh was skipped.** Scheduled refreshes pause for a source while its
  [history load](load-history.md) runs.
