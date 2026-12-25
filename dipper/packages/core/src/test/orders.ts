// A small made-up shop that runs low on hoodies, with the real order commands and a kernel that a
// test moves by hand.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "bun:test";
import Type from "typebox";
import type { Context } from "../command.ts";
import type { Mail } from "../email.ts";
import { InboxItem, InboxList } from "../inbox/schema.ts";
import { drain } from "../kernel/steps.ts";
import type { Kernel } from "../kernel/types.ts";
import { orderTasks } from "../orders/task.ts";
import { OrderRow, OrderView } from "../orders/schema.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { openWork } from "../tasks/open.ts";
import { clientRepo } from "./client-repo.ts";
import { cubeReply, type StartedCube } from "./fake-cube.ts";
import { answer } from "./result.ts";

export const HOODIE = "HOODIE-BLUE";
export const DAY = 86_400_000;

const SETUP = `stock: { sku: stock.sku, title: stock.title, on_hand: stock.on_hand, incoming: stock.incoming }
sales: { sku: sales.sku, units: sales.units, date: sales.at }
send_to: li@acme.com
spare_days: 14
cover_days: 28
suppliers:
  wooly: { name: Wooly Mills, email: orders@wooly.example, lead_days: 35 }
  other: { name: Other Knits, email: hi@other.example, lead_days: 35 }
products:
  HOODIE-BLUE: { supplier: wooly, price: 29, pack: 10 }
  SOCKS: { supplier: wooly, price: 3 }
`;

export interface Shop {
  readonly repo: string;
  /** Units on hand, and sold a day, by product. */
  readonly stock: Record<string, { onHand: number; daily: number }>;
  readonly mail: Mail[];
  at: Date;
  send: (mail: Mail) => Promise<void>;
  readonly as: (person?: string) => Context;
  readonly run: (name: string, input: object, person?: string) => ReturnType<typeof runCommand>;
  readonly kernel: () => Kernel;
  /** Has the server do what is due, again and again until nothing is. */
  readonly work: () => Promise<void>;
  readonly pass: (ms: number) => void;
  /** Changes a file of the client repo. */
  readonly edit: (file: string, from: string, to: string) => Promise<void>;
}

/** Answers a query of stock or of sales from the shop as it is. */
function reply(shop: Pick<Shop, "stock">, query: unknown): Record<string, unknown> {
  const asked = JSON.stringify(query);
  const skus = Object.entries(shop.stock).filter(([sku]) => asked.includes(sku));
  if (asked.includes("stock.on_hand")) {
    return cubeReply(
      skus.map(([sku, { onHand }]) => ({
        ...{ "stock.sku": sku, "stock.title": sku.toLowerCase() },
        ...{ "stock.on_hand": String(onHand), "stock.incoming": "0" },
      })),
      {
        measures: { "stock.on_hand": "On hand", "stock.incoming": "Incoming" },
        dimensions: { "stock.sku": "SKU", "stock.title": "Product" },
      },
    );
  }
  const [, from = "", to = ""] = /"dateRange":\["([\d-]+)[^"]*","([\d-]+)/.exec(asked) ?? [];
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  return cubeReply(
    skus.map(([sku, { daily }]) => ({ "sales.sku": sku, "sales.units": String(daily * days) })),
    { measures: { "sales.units": "Units" }, dimensions: { "sales.sku": "SKU" } },
  );
}

export async function openShop(cube: StartedCube): Promise<Shop> {
  const repo = await clientRepo(true);
  await writeFile(join(repo, "orders.yaml"), SETUP);
  await writeFile(join(repo, "dipper.config.yaml"), "timezone: America/New_York\n");
  cube.members.set("everyone", [
    { name: "stock.sku", kind: "dimension", type: "string" },
    { name: "stock.title", kind: "dimension", type: "string" },
    { name: "stock.on_hand", kind: "measure" },
    { name: "stock.incoming", kind: "measure" },
    { name: "sales.sku", kind: "dimension", type: "string" },
    { name: "sales.units", kind: "measure" },
    { name: "sales.at", kind: "dimension", type: "time" },
  ]);
  const stores = memoryStores((error) => {
    throw error;
  });
  const mail: Mail[] = [];
  const shop: Shop = {
    ...{ repo, mail, at: new Date("2026-11-18T14:00:00.000Z") },
    stock: { [HOODIE]: { onHand: 300, daily: 10 }, SOCKS: { onHand: 5000, daily: 4 } },
    send: async (each) => {
      mail.push(each);
      return Promise.resolve();
    },
    as: (person = "li") => ({
      ...{ ...cube.as(`${person}@acme.com`, repo), ...stores },
      ...{ now: () => shop.at, timezone: "America/New_York", pagesUrl: "https://dipper.example" },
      inboxMail: async (each) => shop.send(each),
    }),
    run: async (name, input, person) => runCommand(name, input, shop.as(person)),
    kernel: () =>
      openWork(
        shop.as(),
        orderTasks({
          contextOf: async (person) => Promise.resolve(shop.as(person.replace("@acme.com", ""))),
        }),
      ),
    work: async () => {
      while ((await drain(shop.kernel())) > 0) {
        // It goes on until nothing is due.
      }
    },
    pass: (ms) => {
      shop.at = new Date(shop.at.getTime() + ms);
    },
    edit: async (file, from, to) => {
      const text = await readFile(join(repo, file), "utf8");
      expect(text).toContain(from);
      await writeFile(join(repo, file), text.replace(from, to));
    },
  };
  cube.replies.push(...Array.from({ length: 500 }, () => (query: unknown) => reply(shop, query)));
  return shop;
}

const Suggested = Type.Object({ orders: Type.Array(OrderRow), summary: Type.String() });

export const viewOf = async (shop: Shop, order: string, person?: string): Promise<OrderView> =>
  answer(OrderView, await shop.run("order.get", { order }, person));

/** What Dipper writes down when it looks at stock. */
export async function look(shop: Shop): Promise<OrderRow[]> {
  return answer(Suggested, await shop.run("order.suggest", {})).orders;
}

/** The newest thing a person's Inbox holds about an order. */
export async function threadOf(shop: Shop, person: string): Promise<InboxItem | undefined> {
  const { items } = answer(InboxList, await shop.run("inbox.list", {}, person));
  const row = items.find(({ source }) => source === "order");
  return row && answer(InboxItem, await shop.run("inbox.get", { id: row.id }, person));
}

export const saysIn = async (shop: Shop, person: string): Promise<string> =>
  (await threadOf(shop, person))?.messages.at(-1)?.text ?? "";

/** Whether a person's Inbox waits for them. */
export const isAsked = async (shop: Shop, person: string): Promise<boolean> =>
  (await threadOf(shop, person))?.needsAnswer === true;

/** Answers the question in a person's Inbox. */
export async function answerIn(
  shop: Shop,
  person: string,
  decision: "allow" | "decline" = "allow",
): ReturnType<typeof runCommand> {
  const item = await threadOf(shop, person);
  const message = item?.messages.findLast(({ request }) => request !== undefined);
  const { id, version } = item ?? {};
  return shop.run("inbox.answer", { id, version, message: message?.id, decision }, person);
}

/** A hoodie order that li sent, which waits for someone's yes. */
export async function waiting(shop: Shop): Promise<string> {
  const [row] = await look(shop);
  const order = row?.id ?? "";
  expect(await shop.run("order.send", { order, version: 1 })).toMatchObject({ ok: true });
  await shop.work();
  return order;
}
