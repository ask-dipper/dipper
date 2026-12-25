// What every order store must do, for the tests of each.
import { Value } from "typebox/value";
import { suggestion, type Item } from "./plan.ts";
import { OrdersFile, type Order } from "./schema.ts";
import type { OrderStore } from "./store.ts";

const ITEM: Item = {
  ...{ sku: "A / 1", title: "A", available: 10, onHand: 10, daily: 1 },
  ...{ supplier: "s", price: 2, leadDays: 14, pack: 12 },
};
const SETUP = Value.Parse(OrdersFile, {
  stock: { sku: "stock.sku", on_hand: "stock.on_hand" },
  sales: { sku: "sales.sku", units: "sales.units", date: "sales.at" },
  ...{ send_to: "suppliers", suppliers: {}, products: {} },
});

/** An order as Dipper would write it down that day. */
export const orderOn = (day: string, sku = ITEM.sku): Order =>
  suggestion({ ...ITEM, sku }, SETUP, { day, now: new Date(`${day}T12:00:00.000Z`) });

/** Saves on top of the version before, and too early, too late, and twice. */
export async function playOrders(store: OrderStore): Promise<unknown> {
  const first = orderOn("2026-11-18");
  const saved = [
    await store.save({ ...first, revision: 2 }),
    await store.save(first),
    await store.save(first),
    await store.save({ ...first, revision: 3 }),
    await store.save({ ...first, revision: 2, title: "B" }),
    await store.save(orderOn("2026-11-19")),
    await store.save(orderOn("2026-11-19", "Z")),
  ];
  const ids = (orders: readonly Order[]) => orders.map(({ id, revision }) => [id, revision]);
  return {
    saved,
    first: await store.get(first.id),
    all: ids(await store.list()),
    one: ids(await store.list("A / 1")),
    none: [await store.get("nothing"), await store.list("nothing")],
  };
}

export const ORDER_ANSWERS = {
  saved: [false, true, false, false, true, true, true],
  first: { ...orderOn("2026-11-18"), revision: 2, title: "B" },
  all: [
    ["A-1-2026-11-19", 1],
    ["Z-2026-11-19", 1],
    ["A-1-2026-11-18", 2],
  ],
  one: [
    ["A-1-2026-11-19", 1],
    ["A-1-2026-11-18", 2],
  ],
  none: [undefined, []],
};
