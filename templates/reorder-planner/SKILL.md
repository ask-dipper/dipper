---
name: template-reorder-planner
title: Reorder planner
kind: custom
teams: [operations, finance]
description: What to buy, how much, and by when.
about: A list of products to reorder, soonest first. The team changes quantities, approves them, and turns them into orders the way you already place them.
---

Ask how they decide what to reorder today, and what happens once they have. If stock levels aren't here, ask which tool counts them and offer to connect it. Meanwhile the person can paste a count.

Start with these and put them in the app's Settings, for everything and for one supplier or product: 14 days for delivery, 7 days of stock in reserve, an order that lasts 30 days, and daily sales averaged over the last 28 days. Say you used them, and offer to change them or to allow for season.

Build a table, with the soonest order date first:

- Each product shows its stock left in days as a bar, with a mark for the supplier's delivery time.
- The date to order by. Say "Late" in words when it has passed.
- A suggested quantity that people can change, and an "Approve" button.
- A click on a row shows how the suggestion was worked out, stock already on its way, and notes.
- A search box, and a filter for status and supplier.

Days left are stock on hand divided by average daily sales. The date to order by counts stock on its way too: today plus the days both will last, minus the delivery time and the reserve. So a product is never late with nothing to buy. If it's out of stock with enough on its way, say "On its way" instead of "Late". The quantity covers daily sales for the delivery time, the reserve and the days the order should last, minus stock on hand and stock on its way, and never goes below 0. If stock on its way isn't here, let people enter it.

Mark a product that ran out during the sales window, since its sales look lower than demand, and offer to count only the days it was in stock. Show products with no recent sales apart.

Then work out with them what turns approved rows into an order. It could be:

- A file for each supplier, in the layout their purchasing tool or the supplier already takes.
- A draft purchase order in the tool they buy with.
- An email or a ticket to the supplier, written and ready to go.
- "Mark as ordered", with the date and who did it, for an order made by phone.

Show the order and its total first, and mark its rows as ordered once it's made. Count an ordered quantity as stock on its way until it shows up in the live figures or someone marks it received, so nobody buys it twice. Move ordered rows below the ones still to decide.

Store settings, quantities, statuses and notes in the app's own shared tables, keyed by the product's ID. Read stock and sales live. Keep an approved quantity when the suggestion changes later, and show both.
