// Reordering stock: notice, decide, act, check. An order is a saved thing. Every version is kept, the
// one that went out is the published one, and how it turned out is saved beside it.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Item, type Stock } from "../../connectors/stock/stock.ts";
import { csv, type Supplier } from "../../connectors/supplier/supplier.ts";
import { Refused, type Call, type Task, type Thing } from "../../kernel/types.ts";

const DAY = 86_400_000;
/** Days of stock to keep in hand, and days an order should last once it is here. */
const [SPARE, COVER] = [14, 28];
/** After someone decides not to order, how long before it is brought up again. */
const QUIET = 14 * DAY;

export const Order = Type.Object({
  sku: Type.String(),
  title: Type.String(),
  supplier: Type.String(),
  /** 0 means decided against. */
  quantity: Type.Integer({ minimum: 0 }),
  price: Type.Number(),
  lead_days: Type.Number(),
  /** What Dipper suggested, and the sales a day it was based on. These never change. */
  suggested: Type.Integer(),
  daily: Type.Number(),
  why: Type.String(),
  /** What the last person to change it said. */
  note: Type.String(),
  at: Type.String(),
});
export type Order = Static<typeof Order>;

const round = (value: number): number => Math.round(value * 100) / 100;
const count = (value: number): string => Math.round(value).toLocaleString("en-US");
const money = (value: number): string => value.toLocaleString("en-US", { style: "currency", currency: "USD" });
const dailyOf = ({ sold_28_days }: Item): number => sold_28_days / 28;
/** How many it would take to last until the next order's stock runs down. */
const needed = (item: Item): number => dailyOf(item) * (item.lead_days + SPARE + COVER) - item.on_hand;
const orderOf = ({ name, body }: Thing): Order => {
  if (!Value.Check(Order, body)) throw new Refused(`${name} can't be read as an order.`);
  return body;
};

/** Orders sent and not yet checked, for one product. */
async function onTheWay(call: Call, sku: string): Promise<string[]> {
  const orders = await call.things("order");
  const found = await Promise.all(orders.map(async (each) => {
    const sent = orderOf(each).sku === sku ? await call.thing("order", each.name) : undefined;
    return sent !== undefined && (await call.thing("outcome", each.name)) === undefined ? [each.name] : [];
  }));
  return found.flat();
}

/** The same, from the record itself: it knows of one sent a moment ago, or that may have been. */
async function alsoSent(call: Call, sku: string): Promise<string | undefined> {
  for (const { id, state, facts, acted } of await call.past("order.send", 365)) {
    const order = String(facts?.["order"]);
    if (id === call.id || acted === null || state === "failed" || facts?.["sku"] !== sku) continue;
    if ((await call.thing("outcome", order)) === undefined) return order;
  }
  return undefined;
}

const Drafts = Type.Object({
  count: Type.Number(), title: Type.String(), body: Type.String(),
  orders: Type.Array(Type.Object({ name: Type.String(), order: Order })),
});

/** Notice: what will run out before a new order could get here. */
const suggest: Task = {
  name: "reorder.suggest",
  about: "Works out what to order before it runs out",
  input: Type.Object({ rows: Type.Array(Item) }),
  output: Drafts,
  changes: false,
  async run({ rows }: { rows: Item[] }, call) {
    const saved = await call.things("order");
    const orders: { name: string; order: Order }[] = [];
    for (const item of rows) {
      const daily = dailyOf(item);
      if (daily <= 0 || item.on_hand > daily * (item.lead_days + SPARE)) continue;
      const mine = saved.map((each) => ({ ...each, order: orderOf(each) })).filter(({ order }) => order.sku === item.sku);
      const open = mine.some(({ order, published }) =>
        !published && (order.quantity > 0 || call.now.getTime() - Date.parse(order.at) < QUIET));
      if (open || (await onTheWay(call, item.sku)).length > 0) continue;
      const suggested = Math.ceil(needed(item) / item.pack) * item.pack;
      const left = item.on_hand / daily;
      const why = `${count(item.on_hand)} left, selling ${round(daily).toLocaleString("en-US")} a day, so it runs out in about ${count(left)} days. A new order takes ${String(item.lead_days)}.`;
      const { sku, title, supplier, price, lead_days } = item;
      orders.push({
        name: `${sku} ${call.now.toISOString().slice(0, 10)}`,
        order: { sku, title, supplier, price, lead_days, quantity: suggested, suggested, daily: round(daily), why, note: "", at: call.now.toISOString() },
      });
    }
    const body = orders.map(({ name, order }) =>
      `- ${order.title}: ${order.why} I drafted ${count(order.quantity)} for ${money(order.quantity * order.price)} (${name}).`);
    return { result: { count: orders.length, title: `${String(orders.length)} to reorder`, body: body.join("\n"), orders } };
  },
};

const save: Task = {
  name: "order.draft",
  about: "Saves orders as drafts nobody outside sees",
  input: Type.Object({ orders: Drafts.properties.orders }),
  output: Type.Object({ saved: Type.Number() }),
  changes: true,
  safeAgain: true,
  needs: "orders.write",
  ask: () => undefined, // A draft goes nowhere until someone sends it.
  async run({ orders }: Pick<Static<typeof Drafts>, "orders">, call) {
    for (const { name, order } of orders) await call.save({ kind: "order", name, body: order }, 0);
    return { result: { saved: orders.length } };
  },
};

const Change = Type.Object({ order: Type.String(), after: Type.Integer(), quantity: Type.Integer({ minimum: 0 }), note: Type.String() });

/** Decide: a person, or Dipper for them, changes the draft. It takes today's price and supplier. */
const change = (stock: Stock): Task => ({
  name: "order.change",
  about: "Changes how many a draft orders. 0 decides against it",
  input: Change,
  output: Type.Object({ version: Type.Number() }),
  changes: true,
  safeAgain: true,
  needs: "orders.write",
  ask: () => undefined,
  async run({ order: name, after, quantity, note }: Static<typeof Change>, call) {
    const from = await call.thing("order", name, after);
    if (from === undefined) throw new Refused(`There is no version ${String(after)} of ${name}.`);
    if ((await call.thing("order", name)) !== undefined) throw new Refused(`${name} has already been sent.`);
    const old = orderOf(from);
    const { price, supplier, lead_days } = (await stock.read()).find(({ sku }) => sku === old.sku) ?? old;
    const body = { ...old, price, supplier, lead_days, quantity, note, at: call.now.toISOString() };
    return { result: { version: await call.save({ kind: "order", name, body }, after) } };
  },
});

const Which = Type.Object({ order: Type.String(), version: Type.Integer() });
const Send = Type.Object({ ...Which.properties, by: Type.String(), body: Order });

const read: Task = {
  name: "order.read",
  about: "Reads one version of an order",
  input: Which,
  output: Send,
  changes: false,
  needs: "orders.write",
  async run({ order, version }: Static<typeof Which>, call) {
    const found = await call.thing("order", order, version);
    if (found === undefined) throw new Refused(`There is no version ${String(version)} of ${order}.`);
    return { result: { order, version, by: found.by, body: orderOf(found) } };
  },
};

/** Act: the one step that can't be taken back. */
const send = (stock: Stock, supplier: Supplier): Task => ({
  name: "order.send",
  about: "Sends an order to its supplier",
  input: Send,
  output: Type.Object({ sent_at: Type.String() }),
  changes: true, // And not safe again: a second email is a second order.
  needs: "orders.write",
  once: ({ order }: Static<typeof Send>) => order,
  touches: ({ body }: Static<typeof Send>) => [`product ${body.sku}`],
  facts: ({ order, body: { sku, supplier: from, quantity, price } }: Static<typeof Send>) => ({ order, sku, supplier: from, quantity, cost: round(quantity * price) }),
  ask: ({ order, body: { title, supplier: from, quantity, price, suggested, why, note } }: Static<typeof Send>) =>
    [
      `Order ${count(quantity)} ${title} from ${from} for ${money(quantity * price)} (${order}).`,
      why,
      quantity === suggested ? "That is what Dipper suggested." : `Dipper suggested ${count(suggested)}.`,
      ...(note === "" ? [] : [`Note: ${note}`]),
    ].join("\n"),
  async run({ order, version, body }: Static<typeof Send>, call) {
    // A yes can be days old. What must be the same, and what must still be true, is looked at now.
    const newest = (await call.things("order")).find(({ name }) => name === order);
    if (newest?.version !== version || !Value.Equal(newest.body, body)) throw new Refused(`${order} was changed after it was sent for a yes.`);
    if (body.quantity === 0) throw new Refused("There is nothing to order.");
    const item = (await stock.read()).find(({ sku }) => sku === body.sku);
    if (item === undefined) throw new Refused(`${body.title} is no longer sold.`);
    if (item.supplier !== body.supplier) throw new Refused(`${body.title} now comes from ${item.supplier}.`);
    if (item.price !== body.price) throw new Refused(`The price went from ${money(body.price)} to ${money(item.price)}. Look at it again.`);
    const other = await alsoSent(call, body.sku);
    if (other !== undefined) throw new Refused(`${other} is already on its way.`);
    if (needed(item) < 0.8 * Math.min(body.quantity, body.suggested)) {
      throw new Refused(`It isn't needed as much any more: there are ${count(item.on_hand)} in stock. Look at it again.`);
    }
    await supplier({ to: body.supplier, name: order, csv: csv([{ sku: body.sku, quantity: body.quantity, price: body.price, title: body.title }]) });
    return { result: { sent_at: call.now.toISOString() } };
  },
});

const sent: Task = {
  name: "order.sent",
  about: "Marks the version that went out",
  input: Which,
  output: Type.Object({ title: Type.String(), body: Type.String() }),
  changes: true,
  safeAgain: true,
  needs: "orders.write",
  ask: () => undefined,
  async run({ order, version }: Static<typeof Which>, call) {
    if ((await call.thing("order", order))?.version !== version) await call.publish("order", order, version);
    const { body } = (await call.thing("order", order, version)) ?? {};
    const { quantity, title, supplier, lead_days } = body as Order;
    return { result: { title: `${title} is ordered`, body: `${count(quantity)} from ${supplier}. I'll check in ${String(lead_days)} days, when it should be here, whether the forecast held.` } };
  },
};

const Check = Type.Object({ order: Type.String(), body: Order, sent_at: Type.String() });

/** Check: weeks later, did it go as we thought? */
const checkOrder = (stock: Stock): Task => ({
  name: "order.check",
  about: "Looks back, once an order should be here, at whether the forecast held",
  input: Check,
  output: Type.Object({ title: Type.String(), body: Type.String() }),
  changes: true,
  safeAgain: true,
  needs: "orders.write",
  ask: () => undefined, // It only saves what it found.
  async run({ order, body, sent_at }: Static<typeof Check>, call) {
    const from = new Date(sent_at);
    const due = new Date(from.getTime() + body.lead_days * DAY);
    if (call.now < due) return { wait: { until: due } };
    const [expected, sold] = [body.daily * body.lead_days, await stock.sold(body.sku, from, due)];
    const off = Math.round((sold / expected - 1) * 100);
    const item = (await stock.read()).find(({ sku }) => sku === body.sku);
    const outcome = { expected: Math.round(expected), sold, off, on_hand: item?.on_hand ?? 0, suggested: body.suggested, ordered: body.quantity };
    // Sales stop when the shelf is empty, so they no longer say how many people wanted one.
    const empty = outcome.on_hand <= body.quantity;
    const held = Math.abs(off) <= 15 && !empty;
    if ((await call.thing("outcome", order)) === undefined) {
      await call.publish("outcome", order, await call.save({ kind: "outcome", name: order, body: outcome }));
    }
    return {
      result: {
        title: `${body.title}: ${empty ? "we ran out first" : `the forecast ${held ? "held" : "was off"}`}`,
        body: [
          `While it was on its way we sold ${count(sold)}. I expected ${count(expected)}${off === 0 ? "" : `, so ${String(Math.abs(off))}% ${off > 0 ? "more" : "fewer"}`}.`,
          `There are ${count(outcome.on_hand)} in stock now.`,
          ...(body.quantity === body.suggested ? [] : [`I had suggested ${count(body.suggested)} and we ordered ${count(body.quantity)}.`]),
          ...(empty ? ["The shelf was empty when it came, so more people may have wanted one than bought one."] : held ? [] : ["The next suggestion uses the new pace."]),
        ].join("\n"),
      },
    };
  },
});

export const reorder = (stock: Stock, supplier: Supplier): Task[] => [suggest, save, change(stock), read, send(stock, supplier), sent, checkOrder(stock)];
