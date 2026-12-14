---
title: Schedule a data refresh
for: developers
commands: [load.schedule, load.cadence.preview, load.cadence.set, load.time.set, source.schedule.add]
---

# Schedule a data refresh

A schedule keeps your numbers current without anyone starting a load. You
choose how often each source refreshes: every few minutes for orders during
a sale, once a night for an ad platform that only reports daily. You can still
[start a load by hand](load-data.md) whenever you need one.

**Who can do this:** Anyone can see whether a schedule is on. Developers change schedules, from
**Data health** or by asking in chat.

## Set a schedule

1. Open **Data health** from your account menu, scroll to **Loads** and find
   the source. A new source’s schedule starts switched off so you can verify the
   first load before it repeats.
2. Choose how often to refresh. The options depend on the tool: you may see
   every 5 or 15 minutes, hourly, daily or weekly. A star marks the interval
   Dipper recommends. If you see a warning, the interval is short enough that
   a refresh could come due before the previous one finishes.
3. For a daily or weekly refresh, set the time and check the time zone. Asking
   is often easier than converting in your head:

   > Refresh orders at 6 am New York time every day. What time is that on our schedule?

4. Review the change and switch the schedule on. Then [check when the next run is due](runs-and-the-queue.md).

To pause refreshes, switch the schedule off. Your data and settings stay.

## Audits

Some sources also have an **audit**: a slower, scheduled recheck that rereads
recent data to catch late changes, such as an order edited the day after it
was placed. An audit switches on and off with its refresh. You can set the
time of a daily or weekly one.

Changing the interval has side effects here. Going faster than daily removes
the fixed refresh time and can switch on extra audits. Going back to daily or
weekly removes a custom daily audit time.

## Google Sheets tabs

For [Google Sheets](google-sheets.md), every tab starts on its connection’s
schedule. Change one tab’s time or interval and that tab gets a schedule of its
own, leaving the others alone.

## Where the schedule is saved

Dipper saves the interval and time, under your name, in `client.yaml`. Whether
the schedule is on or off is remembered by the loading service.

You don’t schedule the table builds that follow a load — they trigger
automatically once loads finish, which is why they show as **After loads**
(or **Not scheduled** if that automatic trigger is off).

## Troubleshooting

- **Your change didn’t take effect.** If the loading service can’t read the new
  setting, Dipper puts the old one back and tells you why.
- **A refresh was skipped.** Scheduled refreshes pause for a source while its
  [history load](load-history.md) runs.
- **There’s no schedule to switch on.** Ask Dipper whether the source supports
  one. A few are loaded only by hand.
