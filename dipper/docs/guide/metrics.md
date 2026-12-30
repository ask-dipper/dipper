---
title: Check what a metric counts
for: everyone
commands: [metric.list, metric.history, metric.restore_version, discover, view.open, freshness.list, query.run]
---

# Check what a metric counts

When a number surprises you, or a Dipper dashboard and Shopify disagree, look up
what the metric counts. Each metric has one written definition, and chat,
dashboards and alerts all read from it.

Two words come up everywhere in Dipper. A **metric** is the number you measure,
like net revenue. A **dimension** is how you split it up, like sales channel or
order date. “Net revenue by sales channel” is one metric split by one dimension.

**Who can do this:** Everyone can look up the metrics their groups can use. Changing how a metric is
calculated takes a developer, because the change reaches every chart that uses it.

## Look up a metric

1. Open your account menu (your picture or initials in the top right corner) and
   choose **Metrics**, then search for the metric name. If you’re on Home,
   clicking a live number’s title takes you straight to its definition.
2. Read the definition carefully. If Dipper’s net revenue doesn’t match the
   sales figure in Shopify, check whether both treat shipping, tax, discounts
   and returns the same way. Below the definition, you’ll also see other names
   people use for it (**Also called**), whether higher or lower is better, any
   **Targets** set for it, and the apps it’s **Used in**.
3. Check **Split by** to see which dimensions you can break the number down by,
   then try one in chat:

   > Show net revenue by sales channel for last month. Which date does it use?

4. Before comparing two totals, check what surrounds them: the date range, any
   active filters and [how fresh the data is](freshness.md). A dashboard running
   through yesterday won’t match a Shopify view that includes this morning’s
   orders, even when both are accurate.

You don’t always need to leave the page you’re on. In a chat answer or on a
dashboard, hover over a highlighted metric name to read the same definition.

Once a developer publishes a change to a metric’s definition, the new calculation
applies everywhere at once — in chat, on dashboards and in alerts.

## See and restore earlier versions

If a number changed and you want the old calculation back, the people who may draft
a metric can do it from its history: developers, and editors who have the
`warehouse` scope.

1. Open the metric on the **Metrics** page and choose **History**. It lists each time
   this metric was changed, newest first, with who changed it, when and which parts
   changed. Changes to other metrics in the same area aren’t listed.
2. Choose **Restore** beside a version. Dipper puts it in the metric’s draft, and nothing
   changes for anyone yet. If the metric already has a draft, Dipper asks before
   discarding it.
3. Check the draft’s numbers beside today’s, then choose **Publish**. An editor leaves
   that to a developer.

In chat, you can ask for the same thing:

> What changed in net revenue this month? Put the version from before Tuesday in a draft.

Restoring changes only how that one metric is defined. The name used in queries stays
as it is now, and nobody gains access to the metric. If a group that sees it today
can’t see everything the old version uses, that group is left out.

Some versions can’t be restored, and Dipper says why. The old version may use a metric that is
gone or a column now marked as personal data, or have a setting that only a developer can
change in the model. History follows a metric when its name in queries changes. It
stops where the metric was removed or replaced, or where Dipper can’t tell it is the
same one.

## Troubleshooting

- **You have a definition but no number.** Ask Dipper to look for a [note](notes.md) about it. A note can explain how your team defines sell-through even before a developer [makes it chartable](make-it-chartable.md). Once there’s a metric, its definition decides what the number counts.
- **You can’t find a metric.** Try **Show unlisted** if the page offers it. Some
  metrics are kept out of the main list.
- **A colleague can see it and you can’t.** Metrics are shared with groups.
  [Check your access](access.md).
- **The definition itself looks wrong.** Tell a developer which metric and what
  you expected, with one example, such as an order you think should count.
