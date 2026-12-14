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
   - **Grouping similar items:** “Group our customers by order count and total
     spend over the last year.”

3. Check what else was happening at the same time. Ask “Which dates and filters
   did you use, and did any events overlap?” Dipper lists
   [events your team has recorded](events.md), such as a flash sale or a site
   outage. A sale on the same day is a strong clue, though it isn’t proof on
   its own.

## Turning a finding into a dashboard chart

An analysis stays inside your chat conversation and doesn’t create a new metric.
If you say “Show that as a chart,” Dipper charts the rows it already calculated
without rerunning the statistics or fetching newer data.

Because analysis charts live only in chat, you can’t pin them directly to a
dashboard. Once you know what you want to keep watching, ask for a chart of a
defined metric instead and [add that to an app](build-an-app.md).

## Troubleshooting

- **A day is missing.** Don’t read it as zero. [Check how fresh the data is](freshness.md),
  then ask again for a range of complete days.
- **Too little history.** A trend needs enough points to mean anything. Ask
  for the daily figures and read them yourself, or widen the period.
- **Two numbers moved together.** That alone doesn’t tell you one caused the
  other. Both may follow something else, such as the season.
