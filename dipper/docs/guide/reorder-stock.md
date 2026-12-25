---
title: Reorder stock
for: everyone
commands: [order.list, order.get, order.suggest, order.change, order.send, order.setup.get, order.setup.publish, rules.get, rules.publish, routine.create]
---

# Reorder stock

Dipper can watch what is running low, write an order down, and send it once the
right person agrees. You decide how many. A few weeks later it tells you whether
the forecast held.

**Who can do this:** Editors and developers can see, change and send orders. A
developer sets it up. Admins decide who has to agree.

## Set it up

1. A developer opens **Ask** and says:

   > Set up reordering. Our supplier is Wooly Mills, 35 days from order to
   > arrival. The navy throw costs $29 and comes in packs of 10. Send orders to
   > @maya.

2. Dipper finds where your stock and sales are, and shows what it will save. Check
   each price and lead time, then choose **Allow**.
3. Ask “Look for what to reorder every weekday at 8 am.” See
   [routines](routines.md).

Orders go to your buyer first, who forwards them to the supplier. Send them
straight to suppliers once you trust them.

## Change an order and send it

1. Open **Orders** to see what Dipper wrote down and why. It uses the last 28 days
   of sales, so it doesn’t know that a holiday or a sale is coming.
2. Change the quantity and say why. Use 0 to decide against it. Dipper then leaves
   the product alone for two weeks.
3. Choose **Send**. Unless your rules say otherwise, an admin who didn’t write the
   order has to agree. They find it in their [Inbox](inbox.md).

If you change an order while it waits, nobody is asked about the old one any more.
Send it again.

## Decide who has to agree

An admin can say it in **Ask**:

> Let orders go by themselves up to $5,000 a week for each supplier. Above that,
> finance has to agree.

Dipper shows the new rules in words before it saves them. Nobody can agree to an
order they sent or wrote.

## Troubleshooting

- **The order wasn’t sent.** Your Inbox says why. Dipper looks at price, supplier
  and stock again just before an order goes, and stops when they changed.
- **Dipper says an order may or may not have gone.** It was cut off as it sent the
  order. Ask the supplier, then say which on the order’s page. Dipper never sends
  it twice.
- **Nobody can agree to an order.** The rules want someone in a group that only you
  are in. An admin can change the rules or add someone to the group.
- **A product never shows up.** Only products in the set-up do, and only when they
  would run out before a new order could arrive.
