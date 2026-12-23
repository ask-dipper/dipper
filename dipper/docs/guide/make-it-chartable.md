---
title: Make a table chartable
for: developers
commands: [warehouse.catalog, warehouse.query, mart.list, mart.get, cube.draft, draft.preview, draft.publish, query.run]
---

# Make a table chartable

A reporting table is just rows. Nobody can ask Dipper about it yet, because
Dipper doesn’t know what to count. This last stage is where you say: these
rows are orders, the number people want is the count, they can split it by
channel, and the Sales team may see it.

That definition is called a **cube**. Once it’s published, its numbers appear
on the [Metrics page](metrics.md), in chat and in the dashboard builder. It’s
also the reason two people asking the same question get the same answer.

**Who can do this:** Developers build cubes. Before you publish, agree with the people who’ll use
the numbers on two things: exactly what each [metric](metrics.md) counts, and
which groups should see it.

## Use an existing warehouse

You can leave dbt and refresh jobs with your data team. Dipper needs read access through
Cube to the reporting table or view, not permission to change it. Try asking:

> Find our postal areas view. Check whether each ZIP is present and unique. Show me the
> columns and propose a geography cube for the Commercial group.

Confirm what identifies one row and which fields contain personal information. Review
any filters, multi-column or computed expressions, validated read-only SQL (for window
functions, CTEs or aggregations), and matches to other tables. Dipper checks the selected
columns and types again before publishing. It saves the definition, not a copy of the rows.

## Define the numbers

1. Ask Dipper to look at the [reporting table](shape-tables.md). Confirm what
   one row represents and which columns it has.
2. Describe the numbers and how people can break them down:

   > Each row is an order. Count orders by the day they were placed.
   > Let the Sales group split the count by channel.

   If you need a field from another table, such as a product’s category, say
   how the two match. Be precise: each order line should match exactly one
   product, or totals will be counted twice.
3. Read the draft’s preview. Check the metrics, the fields people can group by,
   the sample numbers, who has access and any warnings. Look closely at rules
   that include or exclude records, such as leaving out test orders.
4. Publish. Then test it against something you trust. Ask Dipper for a number
   you already know — like last month’s order count — and compare it with your
   Shopify report. Finally, [check the freshness time](freshness.md).

## After you publish

Dipper saves the definition, under your name, in `model/cubes/` in your
workspace’s files. The numbers are available as soon as it’s published, and
only to the groups you named.

Changing a published metric’s definition changes every chart that uses it. Tell
the people who rely on it before you do.

## Troubleshooting

- **Dipper refuses a column.** Check that its name and type still match the warehouse and that it was reviewed for this cube. For dbt, [document it first](shape-tables.md).
- **A colleague can’t see the numbers.** Check which groups you named and
  whether they’re in one. See [roles and access](access.md).
- **The number doesn’t match your source tool.** Compare dates, time zones and
  exclusions before assuming the data is wrong.
