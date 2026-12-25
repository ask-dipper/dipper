// A made-up company to run the loop in: Ana buys, Fay approves, Lee sells, and Dipper works for them.
import { fakeShop, type Line, type Shop } from "../../connectors/stock/fake.ts";
import { readStock } from "../../connectors/stock/stock.ts";
import type { Supplier } from "../../connectors/supplier/supplier.ts";
import type { Db } from "../../kernel/db.ts";
import { draft, kernel, publish, start, type Kernel } from "../../kernel/kernel.ts";
import { savePerson, things } from "../../kernel/store.ts";
import type { Caller, Task } from "../../kernel/types.ts";
import { routine } from "../../layers/routine.ts";
import { rules, saveRules } from "../../layers/rules.ts";
import { workflow } from "../../layers/workflow.ts";
import { message } from "../../tasks/message.ts";
import { everyMorning, orderRules, sendOrder, watchStock } from "./flows.ts";
import { reorder } from "./orders.ts";

export const ANA: Caller = { person: "ana", via: "person" };
export const FAY: Caller = { person: "fay", via: "person" };
export const DAY = 86_400_000;

export const LINES = (): Line[] => [
  // Sells faster after three weeks than anyone thought.
  { sku: "HOODIE-BLUE", title: "Ridge Hoodie", on_hand: 390, daily: (day) => (day < 21 ? 10 : 13), supplier: "Northmill", price: 29, lead_days: 35, pack: 50 },
  { sku: "SOCKS", title: "Trail Socks", on_hand: 130, daily: () => 5, supplier: "Wooly", price: 4, lead_days: 14, pack: 10 },
  { sku: "MUG", title: "Camp Mug", on_hand: 900, daily: () => 3, supplier: "Kiln", price: 6, lead_days: 21, pack: 12 },
];

export type World = Kernel & { readonly shop: Shop; readonly mail: { person: string; title: string; body: string }[]; readonly pass: (ms: number) => void };

export async function world(
  db: Db, { at = new Date("2026-03-02T12:00:00Z"), lines = LINES(), supplier, extra = [] }: { at?: Date; lines?: Line[]; supplier?: Supplier; extra?: Task[] } = {},
): Promise<World> {
  let now = at;
  const shop = fakeShop(at, () => now, lines);
  const mail: World["mail"] = [];
  const k = await kernel(
    db,
    [
      workflow, routine, saveRules, readStock(shop.stock), ...reorder(shop.stock, supplier ?? shop.supplier), ...extra,
      message(db, (title, body, person) => mail.push({ person, title, body })),
    ],
    { now: () => now, rules },
  );
  await savePerson(db, { id: "ana", name: "Ana", can: ["stock.read", "orders.write"] });
  await savePerson(db, { id: "fay", name: "Fay", can: ["orders.approve", "finance", "rules.write"] });
  await savePerson(db, { id: "lee", name: "Lee", can: ["stock.read"] });
  const saved: [string, string, unknown][] = [
    ["workflow", "watch-stock", watchStock], ["workflow", "send-order", sendOrder],
    ["routine", "watch-stock", everyMorning("America/New_York")], ["rules", "order.send", orderRules],
  ];
  for (const [kind, name, body] of saved) await publish(k, kind, name, await draft(k, "fay", { kind, name, body }));
  return Object.assign(k, { shop, mail, pass: (ms: number) => { now = new Date(now.getTime() + ms); } });
}

/** Sending one version of an order. Asking twice is asking once. */
export const submit = async (k: Kernel, caller: Caller, order: string, version: number): Promise<string> =>
  start(k, caller, { id: `send ${order} v${String(version)}`, task: "workflow.run", input: { name: "send-order", input: { order, version } } });

export const orderFor = async (k: Kernel, sku: string): Promise<{ name: string; version: number; body: { quantity: number } }> => {
  const found = (await things(k.db, "order")).filter(({ name }) => name.startsWith(sku)).at(-1);
  if (found === undefined) throw new Error(`no order for ${sku}`);
  return found as never;
};
