---
title: Check what a metric counts
for: everyone
commands: [metric.list, discover, term.list, view.open, freshness.list, query.run]
---

# Check what a metric counts

When a number surprises you, or two reports disagree, look up what the metric
counts. Each metric has one written definition, and chat, dashboards and alerts
all use it.

Two words come up everywhere in Dipper. A **metric** is the number you measure,
like net revenue. A **dimension** is how you split it up, like sales channel or
order date. “Net revenue by sales channel” is one metric split by one dimension.

**Who can do this:** Everyone can look up the metrics their groups can use. Changing how a metric is
calculated takes a developer, because the change reaches every chart that uses it.

## Look up a metric

1. Open your account menu, the picture or initials in the top right corner, and
   choose **Metrics**. Search for the name you saw in the report. From Home,
   selecting a tile’s title takes you straight to that metric.
2. Read the definition. Suppose Dipper’s net revenue doesn’t match the sales
   figure in Shopify. Check whether both numbers treat shipping, tax, discounts
   and returns the same way. Under the definition you can see other names people
   use for the metric (**Also called**), whether higher or lower is better, and
   the apps it’s **Used in**.
3. Look under **Split by** for the ways you can break the number down. Then try
   it in chat:

   > Show net revenue by sales channel for last month. Which date does it use?

4. Before you compare two totals, compare what’s around them: the dates, the
   filters and [how fresh the data is](freshness.md). A report that runs through
   yesterday won’t match one that includes this morning’s orders, even when both
   are right.

You don’t always need the Metrics page. In a chat answer or on a dashboard,
point at a highlighted metric name to read the same definition.

If a developer changes a definition, the new one applies everywhere at once:
in chat, in apps and in alerts.

## Troubleshooting

- **Not tracked yet.** Your team has written down what a term means but hasn’t
  connected it to data. You can read the definition, but you can’t chart it yet.
  A developer can [make it chartable](make-it-chartable.md).
- **You can’t find a metric.** Try **Show unlisted** if the page offers it. Some
  metrics are kept out of the main list.
- **A colleague can see it and you can’t.** Metrics are shared with groups.
  [Check your access](access.md).
- **The definition itself looks wrong.** Tell a developer which metric and what
  you expected, with one example, such as an order you think should count.
