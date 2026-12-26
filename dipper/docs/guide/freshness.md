---
title: Check how fresh your data is
for: everyone
commands: [freshness.list]
---

# Check how fresh your data is

Every app and chat answer can show an **As of** time. It tells you the point up
to which Dipper knows your data is complete. Check it before you trust a number
for today or this morning.

It isn’t the time you opened the chart, and it isn’t the time the last raw load
finished. A source can have newer data that a dashboard doesn’t include yet
until its reporting build succeeds, and a successful refresh doesn’t mean a
weekly audit ran. If Shopify orders are complete through 9 am, the chart says
**As of 9 am** even when you open it at noon.

**Who can do this:** Everyone can check freshness. Changing how often a source refreshes takes
a developer, who can [change its schedule](schedules.md).

## Check the As of time

![When a chart combines Shopify orders complete through 9:00 AM and Meta Ads complete through 7:00 AM, the chart displays As of 7:00 AM.](diagram:freshness)

1. Find **As of** beside an app’s filters or on a chat answer. Compare it with
   the end of the period you care about. If you’re looking at “today” and the
   data is as of 7 am, you’re seeing the first seven hours of the day.
2. For a chart that combines sources, expect the oldest time. If orders are
   complete through 9 am and ad spend through 7 am, a chart that uses both says
   **As of 7 am**. The slower source sets the time.
3. To see every source, open **Data health** from your account menu, or select
   **As of** on an app. You can also ask “Which source is holding up this chart?”
   If a source is behind, look for a [waiting or failed run](runs-and-the-queue.md).

## Troubleshooting

- **The data is older than you need.** Wait for the next scheduled refresh, or
  ask a developer to [run a load now](load-data.md). If it’s often too old,
  ask them about a faster schedule.
- **There’s no As of time.** Dipper doesn’t know how complete the data is, so
  don’t assume it’s current (you still see the numbers you have permission to
  see). A load time on its own can’t date a dashboard — a developer can check
  which sources the table names and whether the last successful build recorded
  their times. A separately built summary can also have its own build time.
- **The data comes from a connector your team built.** It shows a time once its
  data is loaded by day, or in full. If it was set up without a date to load by,
  ask a developer to [add one](build-a-connector.md).
