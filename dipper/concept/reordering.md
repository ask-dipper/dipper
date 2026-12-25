# Reordering stock

Dipper notices a product that would run out before a new order could arrive, and writes an order down. An editor changes it and asks for it to go. Someone else agrees. Weeks later, Dipper says how it turned out.

This is the first job where Dipper does something outside itself in the company's name. The next one like it waits until a person has used this for a month.

## Setting it up

A developer writes `orders.yaml` with `order.setup.publish`:

```yaml
stock:
  sku: store_inventory.sku
  title: store_inventory.product_title
  on_hand: store_inventory.on_hand_units
  incoming: store_inventory.incoming_units
sales: { sku: products.sku, units: sales.units, date: sales.happened_at }
send_to: maya@acme.com
suppliers:
  wooly: { name: Wooly Mills, email: orders@wooly.example, lead_days: 35 }
products:
  THROW-NAVY: { supplier: wooly, price: 29, pack: 10 }
```

- **`stock` and `sales`** name members of the Cube model, read as whoever asks. Renaming one changes it here.
- **`send_to`** is the buyer, who forwards each order, or `suppliers`, which sends each to the supplier's own address. Start with the buyer.
- **`products`** are the ones Dipper may suggest, with a supplier, a price for one unit and, if it comes in packs, their size.
- **`spare_days`** is how long stock should last beyond an order's arrival, 14 unless set. **`cover_days`** is how long the order itself should last, 28 unless set.

## Noticing

`order.suggest` compares stock, and what is already coming, with the average sales of the last 28 whole days. It writes an order down for each product with less than its lead time and spare days left. A [routine](routines.md#a-routine-without-ai) can run it each morning.

- It leaves a product alone while an order for it is open or on its way, and for two weeks after someone decides against one.
- It reads nothing from stock numbers more than three days old.
- The average knows nothing of a sale, a season or a holiday that is coming. The person does, so every order says what it was based on.

## Changing one

`order.change` writes a new version, with a reason. Every version stays, with who wrote it. Nobody overwrites a version they haven't seen. A quantity of 0 decides against the order.

Changing an order that waits for a yes takes the question back. It has to be sent again.

## Sending one

`order.send` asks for the newest version to go. [The rules](rules.md) decide whose yes that needs. Everyone who may agree is asked in their [Inbox](inbox.md) and by email. The first answer counts, and the others stop being asked.

Just before it goes, Dipper reads everything again. It doesn't go when:

- the order, its price or its supplier changed;
- the product is no longer listed, or another order for it is on its way;
- less than 80% of what was needed is still needed. Ordinary sales don't stop it;
- a rule or the approver's groups no longer allow it.

**It never goes twice.** When Dipper is cut off as it sends, or gets no clear answer, the order says that it may have gone. A person asks the supplier, then says which. Until then it can't change or be sent.

It goes as an email with a CSV file. No cell of the file can start a formula in a spreadsheet. A reply goes to whoever sent the order.

## Checking it

Once the lead time is over, Dipper compares what sold with what it expected, and tells whoever sent the order. It says when the shelf is empty, since sales then no longer show how many people wanted one. It asks them to check that the order arrived, which it can't see.

## Commands

| Command | What it does | Who |
|---|---|---|
| `order.list`, `order.get` | Lists orders, and shows one | Editors |
| `order.suggest` | Writes down what runs low | Editors |
| `order.change` | Writes a new version | Editors |
| `order.send` | Asks for it to go | Editors |
| `order.setup.get`, `order.setup.publish` | Shows and changes `orders.yaml` | Editors see it. Developers change it |
| `run.settle` | Says whether an order that was cut off went | Whoever sent it, or an admin |

Someone who may agree but isn't an editor sees the order in the question itself.
