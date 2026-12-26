---
title: Choose a chart
for: everyone
commands: [query.run, answer.show, answer.chart, app.edit, app.check]
---

# Choose a chart

The right chart makes the answer obvious, and the wrong one hides it. This page
helps you match a chart to the comparison you want to make. You don’t build charts
by hand in Dipper. You describe what you want, and you can ask for a different
view of the same numbers at any time.

**Who can do this:** Anyone can ask for a chart in chat. [Changing a chart on a dashboard](build-an-app.md)
takes an editor or developer who can edit that app.

## Ask for the chart you need

![Dipper’s eight governed chart types: KPI, Line, Bar, Stacked bar, Combo, Scatter, Driver tree, and Table.](diagram:chart-types)

1. Say what you want to compare. Name the [metric](metrics.md), the period and
   how to split it. For example:

   > Show orders by channel for the last four complete weeks. Which channels grew?

2. If the chart Dipper picks doesn’t make the point clear, just ask for another
   — “Show that as bars” is enough. Here’s when each type shines:

   - **KPI (single number):** one headline figure, with a period comparison and
     optional sparkline — great for the top row of a dashboard.
   - **Line:** how a number changes over time. “Orders per week for each
     channel” shows at a glance which channels are growing and which are slipping.
   - **Bar:** how categories compare. “Total orders by channel last month” shows
     your biggest channel right away. Ask for horizontal bars when labels are
     long, like product names.
   - **Stacked bar or area:** how the parts add up to a total. Ask for
     percentages if you care more about each channel’s share than its raw size.
   - **Combo (bars and lines):** two metrics with different scales on one chart,
     such as daily order count as bars with average order value as a line.
   - **Scatter:** how two numbers relate, with a dot for each product or
     customer. Units sold against revenue quickly spots products that sell often
     but earn little.
   - **Driver tree (dashboards only):** breaks one headline metric into the
     factors that produce it, such as revenue split into sessions, conversion
     rate and average order value.
   - **Table:** exact values, or the rows behind a chart.

3. Check the numbers behind the picture. Ask “Show that as a table” or choose
   **View as table** in the answer’s **…** menu. On an app, click a name in a
   chart’s legend to hide or show that series — handy when one big channel
   flattens all the others. Hiding a series only changes your view until the page
   reloads.

Asking for a different chart of the same answer doesn’t re-query your warehouse
when Dipper already has the rows it needs — it just redraws them. If you want
orders placed since your first question, ask Dipper to pull fresh data.

## Add a target, a forecast or marked dates

On a dashboard, an editor can ask Dipper to draw more on a chart:

- **A target or a limit that moves with your data:** “Draw the target line from
  our goals table.” It also works for a table’s highlights and the ends of a
  chart’s axis. If the data has no value, the card says so.
- **A forecast or marked dates:** “Add the forecast to this chart” or “Mark our
  stockouts on this chart.” These go on line, bar and area charts. The legend
  says **Custom calculation** beside one that
  [Python worked out](investigate-a-change.md).

**Custom calculation** also shows on a card when you hover over it, if something
beyond your team’s metrics worked its numbers out. Hover over the label to read
how, in one sentence. Ask Dipper to reword the sentence if it isn’t clear.

## Troubleshooting

- **A driver tree asks for one total per period.** Ask Dipper to keep the date
  filter and comparison but remove grouping by day or category. For a rate,
  ask it to divide the two period totals rather than average the daily rates.
- **A driver tree shows a change without saying how much each driver contributed.**
  Check that the drivers explain the total in both periods. For a rate, check
  whether the number you divide by was zero in either period. A small gap
  appears under **Other (unattributed)** and in the waterfall under **Not attributed**.
- **Bars are side by side when you asked for stacked.** Rates, averages and
  counts of unique customers don’t add up to a meaningful total, so Dipper
  won’t stack them. Side by side is the honest comparison.
- **A flow chart won’t draw.** A flow chart, also called a Sankey chart, needs
  counts of people or items moving between each pair of steps, such as cart to
  checkout. If you only have a total for each step, use bars.
- **The chart is too busy to read.** Ask for fewer things at once: “Only the top
  five products” or “Group the small channels as Other.”
