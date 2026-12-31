---
title: Record business events
for: everyone
commands: [event.list, event.preview, event.publish, event.remove]
---

# Record business events

Six months from now, someone will look at a sharp spike on your sales chart and
wonder what happened. Was it your Black Friday sale, a press mention or a site
outage? Recording **events** pins those dates straight onto your charts and lets
Dipper check for overlapping events whenever you [investigate a change](investigate-a-change.md).

To record why something happened or was decided, [write a note](notes.md).

**Who can do this:** You can see events you have access to. Editors and developers
add, update and remove events. An admin can also choose who [always gets an event](what-dipper-knows.md#choose-what-dipper-always-reads).

## Record a sale, launch or outage

You manage events in chat so Dipper can check the dates and formatting before
saving:

1. Open **Ask** and describe what happened (or what’s planned), with the dates:

   > Record a promotion event for our Spring Sale from April 10 to April 14, 2026
   > on our online store, with a link to our campaign doc.

   Dipper supports six event types: **promotion**, **launch**, **price change**,
   **outage**, **press** and **other**. You can record past or upcoming dates,
   optionally limit an event to specific channels or products, and restrict it
   to specific groups if it shouldn’t be visible workspace-wide.

2. Check the title, type, dates and who will see it. A start date is required.
   The end date, a description, topics and other names are optional. Dipper saves it in the workspace’s database for everyone who can see
   it, keeping its history and letting notes link to it.
3. Look for the marker on any time-series line, bar or stacked bar chart that
   covers those dates. Hover over, tap or tab to a marker to read the event’s
   title and dates. Inspecting a date close to an event lists it under
   **Nearby**, which means only that the dates are close. In chat, Dipper also checks overlapping events when looking at unusual
   days, and can compare one promotion against another (such as this year’s
   Black Friday against last year’s).

To change a date, ask “Extend the Spring Sale through April 15 and keep the
other details.” Check that the new version still has the topics, other names
and description you want. Open the event in [What Dipper knows](what-dipper-knows.md)
to see **What changed** and **Notes about this event**. To remove a duplicate,
ask in chat or choose **Remove** on the event.

## Common questions

- **An event isn’t showing on a chart.** Markers appear on charts with a time
  axis whose dates overlap the event, and can be toggled on or off per chart.
  Check that the event’s dates match your chart’s range and that your group can
  see the event.
- **Did an event cause the jump in sales?** Dipper flags that an event coincided
  with a change, never that it proved cause and effect. Pair the timeline with
  [what changed your sales](investigate-a-change.md) to dig deeper.
