- Reorder stock with Dipper. It notices what would run out before a new order could arrive and
  writes an order down. Change it, send it, and someone else agrees in Inbox. The order goes once, by
  email with a CSV file, first to your own buyer. After the lead time Dipper says how the forecast
  held up. New commands: `order.list`, `order.get`, `order.suggest`, `order.change`, `order.send`,
  `order.setup.get` and `order.setup.publish`. Upgrade step: none. To use it, a developer publishes
  `orders.yaml`, and email must be set up.
- Say what may happen in your company's name without a question, what needs whose yes, and what never
  may, in `rules.yaml`. Limits can add up over days, and for each supplier. Admins change the rules
  with `rules.publish`, which always asks. `rules.get` shows them in words. Until you have any, an
  admin who didn't write an order has to agree to it. Upgrade step: none.
