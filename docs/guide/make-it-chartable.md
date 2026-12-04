---
title: Make it chartable
for: developers
commands: [mart.list, mart.get, cube.draft, draft.preview, draft.publish, query.run]
---

# Make it chartable

## What you get

Numbers people can ask Dipper for and put on apps, from the table you built.

## Who can do it

Developers.

## Steps

1. **Read the table** with `mart.get`. Only columns it describes can be used.
2. **Say what you want from it:** what one row is, which numbers to count (such as orders or
   revenue), what to split them by (such as channel), which date they are counted by, and which
   groups should see them. Dipper never picks the groups for you.
   Fields can come from more than one table. To put product fields on order lines, say so, and
   Dipper looks up the products table in the same cube, matching each line to one product.
3. **Draft and preview.** `cube.draft` saves it, and `draft.preview` shows the numbers and who would
   see them. In chat, review the fields in tables grouped by topic. Each row gives the field's
   query name, what it means, and an example labeled as observed or illustrative. A value Dipper
   could not safely sample is marked Not sampled.
4. **Publish** with `draft.publish`. Then ask for a number to check it.

## What changes and where

One file under `model/cubes/` in your brand's repo, saved under your name.

## If it goes wrong

- **A column is refused.** It isn't described in the table yet. Add it there first
  ([Shape tables](shape-tables.md)).
- **Nobody else sees the numbers.** Only the groups you named do. Change who sees them, or add
  people to a group.
