---
title: Choose a chart
for: everyone
commands: [query.run, answer.show, answer.chart, answer.from_app, app.edit, app.check]
---

# Choose a chart

The right chart makes the answer obvious, and the wrong one hides it. This page
helps you match a chart to the comparison you want to make. You don’t build charts
by hand in Dipper. You describe what you want, and you can ask for a different
view of the same numbers at any time.

**Who can do this:** Anyone can ask for a chart in chat. [Changing a chart on a dashboard](build-an-app.md)
takes an editor or developer who can edit that app.

## Ask for the chart you need

1. Say what you want to compare. Name the [metric](metrics.md), the period and
   how to split it. For example:

   > Show orders by channel for the last four complete weeks. Which channels grew?

2. If the chart Dipper picks doesn’t show what you’re after, ask for another.
   “Show that as bars” is enough. Here’s what each chart is good at:

   - **Line:** how something changes over time. “Orders per week for each
     channel” shows which channels are rising and which are falling.
   - **Bar:** how categories compare. “Total orders by channel last month” shows
     your biggest channel at a glance. Ask for horizontal bars if the labels
     are long, as product names often are.
   - **Stacked bar or area:** how the parts add up to a total. Ask for
     percentages if you care about each channel’s share more than its size.
   - **Scatter:** how two numbers relate, with a dot for each product or
     customer. Units sold against revenue shows which products sell often but
     earn little.
   - **Table:** exact values, or the rows behind a chart.

3. Check the numbers behind the picture. Ask “Show that as a table” or use
   **View as table** in the answer’s **…** menu. On an app, select a name in
   a chart’s legend to hide that series or show it again. This helps when one
   large channel flattens all the others.

## When you change a chart

Asking for another chart of the same answer doesn’t fetch new data. Dipper
redraws the rows it already has when it can identify them. If you want orders
placed since then, ask for fresh data.

Hiding a series changes only your view, and only until the page reloads.

## Troubleshooting

- **Bars are side by side when you asked for stacked.** Rates, averages and
  counts of unique customers don’t add up to a meaningful total, so Dipper
  won’t stack them. Side by side is the honest comparison.
- **A flow chart won’t draw.** A flow chart, also called a Sankey chart, needs
  counts of people or items moving between each pair of steps, such as cart to
  checkout. If you only have a total for each step, use bars.
- **The chart is too busy to read.** Ask for fewer things at once: “Only the top
  five products” or “Group the small channels as Other.”
