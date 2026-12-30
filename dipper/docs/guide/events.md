---
title: Record events and brand context
for: everyone
commands: [event.list, event.preview, event.publish, event.remove, brand.get, brand.history, brand.publish]
---

# Record events and brand context

Six months from now, someone will look at a sharp spike on your sales chart and
wonder what happened. Was it your Black Friday sale, a press mention or a site
outage? Recording **events** pins those dates straight onto your charts and lets
Dipper check for overlapping events whenever you [investigate a change](investigate-a-change.md).

A short **brand context** tells Dipper what you sell, when your busy season
starts and how your team talks. It goes into every chat. To record why
something happened or was decided, [write a note](notes.md).

**Who can do this:** Everyone can read brand context and see the events their
groups have access to. Editors and developers add, update and remove events.
Admins update the workspace’s brand context.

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

## Keep your brand context current

Brand context is one short overview of your business (kept under 1,000 words).
Dipper reads it at the start of every chat and shares it with [Claude or ChatGPT](external-chat.md) when connected.

1. Ask Dipper “Show our brand context” to read what’s currently written.
2. As an admin, ask Dipper to update it with lasting facts about your business,
   such as your main product lines, fiscal calendar, wholesale vs. DTC
   channels, or shorthand terms your team uses:

   > Add to our brand context that “Club” means our monthly subscription box and
   > that our peak season runs October through December.

3. Review the title and full updated text Dipper shows you, then confirm to publish it.
   Dipper keeps the earlier versions, so an admin can ask to go back to one.

Keep numbers and percentages out of brand context. Dipper warns you if it spots
currency amounts or percentages, because live warehouse queries always win over
static text.

## Common questions

- **An event isn’t showing on a chart.** Markers appear on charts with a time
  axis whose dates overlap the event, and can be toggled on or off per chart.
  Check that the event’s dates match your chart’s range and that your group can
  see the event.
- **Did an event cause the jump in sales?** Dipper flags that an event coincided
  with a change, never that it proved cause and effect. Pair the timeline with
  [what changed your sales](investigate-a-change.md) to dig deeper.
