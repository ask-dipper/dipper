---
title: Set up Shopify sales
for: everyone
commands: [catalogue.list, catalogue.model, metric.list, request.preview, request.send, skill.get, skill.reference, source.list, source.key.form, source.add, load.list, load.history.start, dbt.draft, dbt.edit, draft.check, draft.preview, draft.publish, cube.draft, cube.edit, query.run, home.set]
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

**Who can do this:** Anyone can open the model and compare its definitions with the metrics they
already see. Setting it up, and approving later updates, takes a developer.

## Set up the model

1. Open **Discover → Data models → Shopify sales**. Read the metrics it defines
   and the ways it can group them, such as by channel or product. The page also
   lists the setup questions and a suggested answer for each.
2. Check that Shopify is connected. If the page says a source is missing and
   you’re not a developer, [request developer help](discover.md#request-developer-help).
   A developer chooses **Add key** to enter the Shopify key in Dipper’s secure
   form, then [connects the source](connect-a-tool.md). Never paste a key into
   chat.
3. As a developer, choose **Set up in chat**. Dipper checks what’s already in
   place, then asks how your team counts orders, revenue, refunds, customers and
   products. Answer with your real rules. If finance reports refunds against
   the refund date, say so.
4. Dipper prepares drafts of the tables and metrics. Before you publish them,
   test the numbers. Pick one complete month and compare order count, net
   revenue, average order value and refund rate with Shopify’s own sales report
   for that month.
5. Sort out any differences, then publish. Only after that, [pin the metrics to Home](home.md).

## Publishing and later updates

Reading the model changes nothing. Publishing the drafts changes the
[reporting tables](shape-tables.md) and [metrics](make-it-chartable.md) your
whole workspace uses, so every chart built on them follows.

Later you may see **Update available**. It means your definitions differ from
Dipper’s current standard ones. Often that’s deliberate, because you answered
the setup questions your own way. Choose **Review update in chat** to compare
the two, keep your team’s choices and take only the changes you want. Nothing
changes until you approve the new drafts.

## Troubleshooting

- **Totals don’t match Shopify.** Small gaps usually come from definitions, not
  errors. Check [what the metric counts](metrics.md), whether both reports cover
  the same dates and time zone, and [how fresh the data is](freshness.md). Do
  this before you change a definition.
- **There’s no Set up in chat.** Setup takes a [developer](access.md) and needs
  chat. If you have both, ask whoever hosts your workspace to check that data
  loading is set up.
- **A model says Coming soon.** It’s on Dipper’s roadmap — you can see it listed
  in **Data models**, though you can’t open or set it up yet.
