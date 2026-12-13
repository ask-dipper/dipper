---
name: shopify-sales
description: Set up a Shopify brand's standard orders, sales with refunds and discounts, new and returning customers, and products, counted the way Shopify's own reports count them, or bring a brand's copy up to date with Dipper's. Use when someone asks to set up, configure, or update Shopify sales, orders, revenue, or customers.
---

This skill is a plugin: instructions for you to set up Shopify sales for a brand, with the
standard dbt models and cubes as reference files. A brand's team checks Dipper against Shopify
first, so matching Shopify is what earns their trust. Change a definition only when the brand
asks for something else.

Get the standard files with `skill.reference` (pass `marts` — the warehouse's marts schema —
if the workspace has no dbt-backed cubes yet). Each comes fitted to this client, with the path
where it goes. Read a command's input with `command.describe` before you run it for the first
time.

To wait for a run, in Dipper's chat end your turn: Dipper says when the run ends, and you carry
on from there. Elsewhere, call `run.wait` once for a single run, or `load.history` (with the
returned backfill `id`) to check a `load.history.start` backfill.

## Before asking anything

1. Find where the workspace is. `source.list` and `load.list` show whether the Shopify orders,
   products, and costs sources (`shopify_orders`, `shopify_products`, `shopify_costs`) are on
   and loaded. `mart.list` and `cube.list` show what the brand already has, and
   `draft.list` with kind `dbt` shows drafts left from an earlier try.
2. If the brand already has the models at the paths `skill.reference` gives, this is an update:
   go to "Bringing a brand up to date".
3. If it has a model or cube under one of the reference names somewhere else, stop and ask. Never
   write over the brand's own files.
4. Turn on what is missing with `source.add`, and load a recent month (with `load.history.start`
   for a `byDay` source, tracked via `load.history` outside chat), enough to ask good questions.
   Wait for `shopify_orders` and `shopify_products` to finish loading before querying them;
   `shopify_costs` can finish loading while you ask the questions.
5. Look at the loaded orders, so each question comes with what you found.

## The questions

Ask them one at a time, in order, in the question card. Say what you found, in plain words, with
counts. Each has a usual answer, which the reference files give as shipped, and "not sure" keeps
it.

1. **Which orders should not count as sales?** Usual: test orders are left out, and cancelled
   orders are taken off the day they were placed, as Shopify does. Look first at the most common
   order tags overall and the tags most common on zero-dollar orders (grouped by `normalized_tag`), with
   how many orders carry each and how many are worth nothing.
2. **What are your sales channels called, and which count in the headline numbers?** Usual: every
   channel counts, under the name Shopify gives it. Look first at each channel with its order
   count, zero-dollar order count, revenue, and top order tags on numeric app IDs (to help recognize which
   app each ID is). Ask how channels should be named or grouped, and whether there is any
   additional channel or subchannel nuance (such as Retail vs. Ecommerce, or D2C vs.
   Bulk/Wholesale/marketplaces).
3. **What is your headline revenue number?** Usual: net revenue, which is product sales after
   discounts and refunds, plus shipping, before tax. Look first at the last full month as net
   revenue and as net sales.
4. **When should a refund count?** Usual: on the day it is processed, as Shopify does. Look first
   at the last full month's net revenue with refunds on their own day and on the order's day.
5. **Who is a new customer?** Usual: someone placing their first order that wasn't cancelled.
   Orders without a known customer are guests. Look first at the share of orders without a known
   customer. If only a recent slice of `shopify_orders` is loaded, note that new-vs-returning
   counts need full order history backfilled to avoid counting earlier customers as new.
6. **How do you group products?** Usual: by Shopify's product type. Look first at how many
   products have a type and how many have a vendor, along with their top values. Ask whether
   they group products with Shopify's fields or maintain product categorization outside Shopify
   (such as an item master sheet or another source).

## Where brands usually differ

- **Orders that aren't sales.** Replacements, exchanges, and gifts to creators are often real
  orders worth nothing, marked with a tag. Leave out a tag only when nearly all its orders are
  worth nothing — or keep them in to match Shopify and add boolean `is_<kind>` flags (such as
  `is_replacement` or `is_gifting`) so the brand can filter or slice them in analyses. A tag whose
  orders are paid for, such as wholesale, is a channel or flag, not something to leave out.
- **Channels.** Shopify names the online store `web` and point of sale `pos`. Orders made by an
  app carry the app's ID number until someone names it — top tags and zero-dollar share help identify them.
  Some brands group channels into broader buckets (such as `pos` as Retail and everything else as
  Ecommerce) and add a `subchannel` dimension for nuances like D2C, Bulk/Wholesale, or
  marketplaces. Ask how they want channels grouped or named.
- **Refunds.** Finance teams often want a refund counted on the day it was processed, which is
  the usual answer. Merchandising teams sometimes want it back on the order's day. If both are
  wanted, keep the usual answer and add a second metric on top.
- **Guests.** A store with many guest orders undercounts returning customers. Say how large the
  share is before asking who counts as new.
- **Things that aren't products.** Gift cards and tips are already left out of sales, as in
  Shopify. Shipping protection sold as a product is not: ask whether it should count.

Fit the brand in the first of these that works:

1. An answer to one of the questions, made as a change to the draft.
2. Something new on top: a metric or dimension added to one of the cubes, or a new table that
   reads the standard tables.
3. A change to one of the standard files.

## How the tables are shaped

Keep to these in every change to the standard tables, and in any other table on Shopify orders or
sales the person asks for, such as a wider orders table.

- **Amounts are positive.** Discounts and refunds are positive amounts taken off gross sales. Only
  a figure that is truly negative, such as net revenue on a day with more refunds than sales,
  carries a minus sign.
- **Refunds, not returns.** Call products given back refunds, never returns or sales reversals: a
  refund doesn't always come with an item sent back.
- **One currency.** Every amount is in the shop's currency. Leave out Shopify's presentment
  amounts, which are in the buyer's currency.
- **IDs are numbers.** A Shopify ID keeps only its number, without the gid://shopify/ prefix.
- **An order's value is its net revenue to date.** Don't add a value as placed, or a flag saying
  whether an order has its original sales.
- **Only the columns asked for.** Leave out what the standard tables don't have, such as Shopify's
  own order totals, counts of fulfillments, refunds, or transactions, and lists of IDs, unless the
  person asks for one. Say that `source.tables` lists what else the Shopify data holds.

## Setting it up

Show the steps with the plan tool, and keep it current.

1. Draft each dbt model from `skill.reference` with `dbt.draft`, as it came, models that others
   read first. Make each answer that wasn't the usual one as a change to its draft, and say what
   you changed. If a mart joins a raw table Pipelines doesn't clean (such as a Google Sheets item
   master), ask about PII, declare it with `source.declare`, and draft its `stg_<source>__<table>`
   staging model first so the mart reads it with `ref()`.
2. Confirm any background `shopify_costs` load from setup has succeeded (via `load.history` or
   `load.list`), then check the models with `draft.check`, wait for its run, and read it with
   `draft.check.get`. If it fails, say why in plain words and stop.
3. Tell the person what publishing adds — normally four tables and four cubes, plus any drafted
   staging models — and that the check passed. When they agree, publish each model with
   `draft.publish`, wait for the build's run, then draft each cube with `cube.draft` and publish it
   with `draft.publish`.
4. If a step stops partway, pick up from the drafts already saved and the files already
   published. Don't start again.

## Before the numbers go on Home

Show the last full month's `orders.count`, `sales.net_revenue`, `orders.average_order_value`,
and `sales.refund_rate` beside what the brand sees in Shopify's sales report for the same month,
and say what explains any difference. A wrong number goes back to the question behind it. Put
`sales.net_revenue`, `orders.count`, `orders.average_order_value`, and `sales.refund_rate` on
Home with `home.set` only when the person says the numbers look right.

## Bringing a brand up to date

1. Get the standard files with `skill.reference`, and read the brand's copy of each at the same
   path.
2. Show each difference in plain words: what the standard now does, and what the brand's copy
   does. Say which differences look like the brand's own choices, such as an answer to one of
   the questions or a metric they added, and keep those unless the person says otherwise.
3. Keep the team's choices. Read existing models with `dbt.get` and draft only the approved
   differences with `dbt.edit` and `cube.edit`. Use `dbt.draft` and `cube.draft` for new files.
   Check the drafts and show `draft.preview` before asking to publish the versions they saw.
   Show the same comparison numbers again afterwards.
