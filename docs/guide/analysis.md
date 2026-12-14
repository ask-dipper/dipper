---
title: Investigate a change in sales
for: everyone
commands: [stats.compare, stats.trend, stats.anomaly, stats.correlate, stats.drivers, stats.cluster, event.list, query.run, answer.chart]
---

# Investigate a change in sales

Orders jumped on Friday. Was that a real change or an ordinary busy day? Dipper
can run the statistics for you: whether a day sits outside its usual range,
whether a trend is real, and which channels or products moved the total.

These results carry an **Analysis** label. A metric is a number your team has
defined and checks. An analysis is a calculation Dipper ran for this one question.
The label tells you which you’re reading.

**Who can do this:** Anyone who can read the numbers can ask for an analysis of them, in workspaces
where analysis is set up.

## Investigate a change

1. Start with a fair comparison: two periods of the same length, both complete.

   > Compare orders last week with the week before. Which sales channels changed
   > the most?

2. Narrow it down based on what you see:

   - **One unusual day:** “Was Friday outside the usual range for a Friday?”
     Comparing a Friday with other Fridays avoids being fooled by your normal
     weekly pattern.
   - **A longer shift:** “Are weekly orders trending down over the last six months?”
   - **Two numbers together:** “Did ad spend and orders move together over the
     last 12 weeks?”
   - **What’s behind the total:** “Which products explain the drop in net revenue
     last month?”

3. Ask what else was going on. Try “Which dates and filters did you use, and did
   any events overlap?” Dipper can list events your team has recorded, such as
   a sale or a site outage. A sale on the same day is a reason to look closer.
   It isn’t proof the sale caused the jump.

## What happens to the result

Nothing is saved outside your conversation, and no new metric is created.
“Show that as a chart” draws the rows Dipper already has when it can identify
them. It doesn’t run the analysis again or fetch newer numbers.

A chart drawn from an analysis stays in chat. To put the finding on a dashboard,
ask for a chart of a defined metric instead and [add that to an app](build-an-app.md).

## Troubleshooting

- **A day is missing.** Don’t read it as zero. [Check how fresh the data is](freshness.md),
  then ask again for a range of complete days.
- **Too little history.** A trend needs enough points to mean anything. Ask
  for the daily figures and read them yourself, or widen the period.
- **Two numbers moved together.** That alone doesn’t tell you one caused the
  other. Both may follow something else, such as the season.
