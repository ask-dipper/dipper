---
title: Set up Shopify sales
for: everyone
commands: [metric.list, skill.get, skill.reference, source.list, source.key.form, source.add, load.list, load.history.start, dbt.draft, dbt.edit, draft.check, draft.preview, draft.publish, cube.draft, cube.edit, query.run, home.set]
---

# Set up Shopify sales

Most Shopify brands need the same handful of numbers first: orders, net
revenue, average order value, refund rate, new and returning customers. The
Shopify sales model is a ready-made set of these [metrics](metrics.md), so you
don’t define each one from scratch.

“Ready-made” doesn’t mean “matches how you count.” Does a refund belong to the
day of the order or the day of the refund? Do you report revenue before or
after discounts? Setup asks these questions, and the answers become your
definitions.

**Who can do this:** Anyone can check the [metrics](metrics.md) they can see.
A developer sets up the model and approves updates.

## Set up the model

1. Open **Metrics** to check which sales numbers your team already tracks.
   If you need more, tell a developer what’s missing and how you count it.
2. As a developer, ask Dipper in chat to set up Shopify sales. Dipper checks
   which sources and models you already have. If a source is missing,
   [connect it](connect-a-tool.md). Enter keys only in the secure form.
3. Explain how your team counts orders, revenue, refunds, customers and
   products. For example, tell Dipper if finance counts refunds on the day
   they’re processed.
4. Dipper prepares drafts of the tables and metrics. Before you publish them,
   test the numbers. Pick one complete month and compare order count, net
   revenue, average order value and refund rate with Shopify’s own sales report
   for that month.
5. Sort out any differences, then publish. Only after that, [pin the metrics to Home](home.md).

## Publishing and later updates

Reading the model changes nothing. Publishing the drafts changes the
[reporting tables](shape-tables.md) and [metrics](make-it-chartable.md) your
whole workspace uses, so every chart built on them follows.

To check for updates, ask Dipper to compare your Shopify sales model with
the standard definitions. Some differences reflect choices your team made
during setup. Review those choices before approving any changes.

## Troubleshooting

- **Totals don’t match Shopify.** Small gaps usually come from definitions, not
  errors. Check [what the metric counts](metrics.md), whether both reports cover
  the same dates and time zone, and [how fresh the data is](freshness.md). Do
  this before you change a definition.
- **Setup can’t start.** Ask a [developer](access.md) to check that chat
  and data loading are available in your workspace.
