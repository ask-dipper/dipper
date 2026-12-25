// Reordering stock from a low shelf to an order that is sent once and checked, with the real
// commands and rules (concept/reordering.md).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { MailRefused, type Mail } from "../email.ts";
import { fakeCube } from "../test/fake-cube.ts";
import {
  answerIn,
  DAY,
  HOODIE,
  isAsked,
  look,
  openShop,
  saysIn,
  threadOf,
  viewOf,
  waiting,
  type Shop,
} from "../test/orders.ts";
import { OrdersFile } from "../orders/schema.ts";
import { answer } from "../test/result.ts";
import { validateRepo } from "../validate-repo.ts";

const Setup = Type.Object({ setup: OrdersFile });
const cube = fakeCube();
let shop: Shop;
beforeEach(async () => {
  shop = await openShop(cube);
});

const REFUSED = (words: string) => ({
  ok: false,
  error: { message: saying(words) },
});
const saying = (words: string): unknown => expect.stringContaining(words);
/** How the order stands, and what the person who sent it was last told. */
const stood = async (order: string): Promise<readonly unknown[]> => [
  await stands(order),
  await saysIn(shop, "li"),
];
/** The mail that carries an order, and not word of a question. */
const orders = (): Mail[] => shop.mail.filter(({ files }) => files !== undefined);
const rules = async (text: string) => writeFile(join(shop.repo, "rules.yaml"), text);
const stands = async (order: string) => (await viewOf(shop, order)).stands;
/** The first order that went out, with its file. */
const sentWords = (): string =>
  orders()
    .flatMap(({ text, files = [] }) => [text, ...files.map((file) => file.text)])
    .join("\n");
const asksIn = async (person: string): Promise<string> =>
  (await threadOf(shop, person))?.messages.at(-1)?.request?.description ?? "";
const change = async (order: string, after: number, quantity: number, person = "li") =>
  shop.run("order.change", { order, after, quantity, note: "Fewer colors" }, person);

it("goes from low stock to sent to checked, with one person changing it and another agreeing", async () => {
  const [row, ...more] = await look(shop);
  expect(more).toEqual([]);
  // 77 days at 10 a day, less the 300 there are, is 470 in packs of ten.
  expect(row).toMatchObject({ sku: HOODIE, quantity: 470, cost: 13_630, supplier: "Wooly Mills" });
  const order = row?.id ?? "";
  expect(await change(order, 1, 350)).toMatchObject({ ok: true });
  expect(await shop.run("order.send", { order, version: 2 })).toMatchObject({
    result: { stands: "asked" },
  });
  await shop.work();
  expect(await isAsked(shop, "li")).toBe(false);
  expect(await isAsked(shop, "maya")).toBe(true);
  expect(await isAsked(shop, "nia")).toBe(true);
  expect(shop.mail.map(({ to }) => to)).toEqual(["maya@acme.com", "nia@acme.com"]);
  const asks = await asksIn("maya");
  expect(asks).toContain("350 of hoodie-blue (HOODIE-BLUE) at $29.00 each, $10,150.00 in all");
  expect(asks).toContain("li@acme.com says: Fewer colors");
  expect(await answerIn(shop, "maya")).toMatchObject({ ok: true });
  await shop.work();
  expect(orders()).toMatchObject([{ to: "li@acme.com", replyTo: "li@acme.com" }]);
  expect(sentWords()).toContain("Please forward this to Wooly Mills at orders@wooly.example.");
  expect(sentWords()).toContain("HOODIE-BLUE,hoodie-blue,350,29,10150,USD");
  expect(await isAsked(shop, "nia")).toBe(false);
  expect(await stood(order)).toEqual(["sent", saying("was sent")]);
});

it("says how it turned out once it should be here", async () => {
  const [row] = await look(shop);
  const order = row?.id ?? "";
  await change(order, 1, 350);
  await shop.run("order.send", { order, version: 2 });
  await shop.work();
  await answerIn(shop, "maya");
  await shop.work();
  shop.pass(20 * DAY);
  await shop.work();
  expect(await stands(order)).toBe("sent");
  shop.stock[HOODIE] = { onHand: 0, daily: 12 };
  shop.pass(16 * DAY);
  await shop.work();
  const { stands: end, outcome } = await viewOf(shop, order);
  expect([end, outcome]).toMatchObject(["checked", { expected: 350, sold: 420, on_hand: 0 }]);
  expect(outcome?.words).toContain("420 sold. I expected 350, so 20% more.");
  expect(outcome?.words).toContain("I had suggested 470, and 350 were ordered.");
  expect(await saysIn(shop, "li")).toBe(outcome?.words ?? "");
  expect(orders()).toHaveLength(1);
});

it("lets nobody agree to their own order, or to one they changed", async () => {
  const [row] = await look(shop);
  const order = row?.id ?? "";
  await change(order, 1, 350, "maya");
  await shop.run("order.send", { order, version: 2 });
  await shop.work();
  expect(await isAsked(shop, "maya")).toBe(false);
  const { waits } = await viewOf(shop, order, "maya");
  expect(waits).toMatchObject({ who: ["nia@acme.com"] });
  expect(waits?.seen).toBeUndefined();
  const { run = "" } = waits ?? {};
  const seen = (await viewOf(shop, order, "li")).waits?.seen ?? "none";
  for (const person of ["li", "maya", "ana"]) {
    expect(await shop.run("run.answer", { run, seen, yes: true }, person)).toMatchObject({
      ok: false,
    });
  }
  await shop.work();
  expect(orders()).toEqual([]);
});

it("lets small orders go by themselves until they add up", async () => {
  await rules(`order.send:
  rules:
    - when: [{ fact: cost, days: 7, most: 14000 }]
      then: go
  otherwise: { approve: [finance] }
`);
  const first = (await look(shop))[0]?.id ?? "";
  await shop.run("order.send", { order: first, version: 1 });
  await shop.work();
  expect(await stands(first)).toBe("sent");
  shop.stock["SOCKS"] = { onHand: 10, daily: 4 };
  const second = (await look(shop))[0]?.id ?? "";
  await shop.run("order.send", { order: second, version: 1 });
  await shop.work();
  // $13,630 and $894 are over $14,000 together, so finance has to agree, and it isn't li's to give.
  expect((await viewOf(shop, second)).waits?.who).toEqual([
    "maya@acme.com",
    "omar@acme.com",
    "sam@acme.com",
  ]);
  expect(orders()).toHaveLength(1);
});

it("counts a yes only for the order as it was shown", async () => {
  const order = await waiting(shop);
  const old = (await viewOf(shop, order, "maya")).waits;
  expect(await change(order, 1, 1000)).toMatchObject({ result: { stands: "open", waits: null } });
  expect(await isAsked(shop, "maya")).toBe(false);
  const late = { run: old?.run, seen: old?.seen, yes: true };
  expect(await shop.run("run.answer", late, "maya")).toMatchObject({ ok: false });
  await shop.work();
  expect(orders()).toEqual([]);
  await shop.run("order.send", { order, version: 2 });
  await shop.work();
  expect(await answerIn(shop, "maya")).toMatchObject({ ok: true });
  await shop.work();
  expect(orders()[0]?.text).toContain("1,000 of hoodie-blue");
});

it("asks again when an order goes somewhere else after the yes was asked for", async () => {
  await waiting(shop);
  await shop.edit("orders.yaml", "send_to: li@acme.com", "send_to: suppliers");
  await answerIn(shop, "maya");
  await shop.work();
  expect(orders()).toEqual([]);
  expect(await asksIn("maya")).toContain("by email to orders@wooly.example.");
  await answerIn(shop, "maya");
  await shop.work();
  expect(orders()).toMatchObject([{ to: "orders@wooly.example" }]);
});

it.each([
  ["the price", "price: 29", "price: 31", "The price went from $29.00 to $31.00"],
  ["the supplier", "supplier: wooly, price: 29", "supplier: other, price: 29", "from Other Knits"],
  ["whether it is sold", "  HOODIE-BLUE: { supplier: wooly, price: 29, pack: 10 }\n", "", "longer"],
])("looks at %s again just before it goes", async (_what, from, to, words) => {
  const order = await waiting(shop);
  await shop.edit("orders.yaml", from, to);
  await answerIn(shop, "maya");
  await shop.work();
  expect(orders()).toEqual([]);
  expect(await stood(order)).toEqual(["open", saying(words)]);
});

it("looks at the need again, and lets ordinary sales pass", async () => {
  const order = await waiting(shop);
  shop.stock[HOODIE] = { onHand: 270, daily: 10 };
  shop.pass(3 * DAY);
  shop.stock[HOODIE] = { onHand: 5000, daily: 10 };
  await answerIn(shop, "maya");
  await shop.work();
  expect(await saysIn(shop, "li")).toContain("It isn't needed as much.");
  shop.stock[HOODIE] = { onHand: 270, daily: 10 };
  await shop.run("order.send", { order, version: 1 });
  await shop.work();
  shop.stock[HOODIE] = { onHand: 240, daily: 11 };
  await answerIn(shop, "maya");
  await shop.work();
  expect(orders()).toHaveLength(1);
});

it("looks at the rules, and at who agreed, again after the yes", async () => {
  const order = await waiting(shop);
  await answerIn(shop, "maya");
  await shop.edit("access.yaml", "role: editor, admin: true", "role: editor");
  await shop.work();
  expect(orders()).toEqual([]);
  expect((await viewOf(shop, order)).waits?.who).toEqual(["nia@acme.com"]);
  await answerIn(shop, "nia");
  await rules(`order.send:
  rules: [{ when: [{ fact: sku, is: ${HOODIE} }], then: never }]
  otherwise: go
`);
  await shop.work();
  expect(orders()).toEqual([]);
  expect(await saysIn(shop, "li")).toContain("never");
});

it("says when nobody can agree", async () => {
  await rules("order.send: { rules: [], otherwise: { approve: [marketing, admins] } }\n");
  const order = await waiting(shop);
  expect((await viewOf(shop, order)).waits?.who).toEqual([]);
  expect(await saysIn(shop, "li")).toContain("Nobody can agree to this order.");
});

it("tells whoever sent it that it was turned down, and lets it be sent again", async () => {
  const order = await waiting(shop);
  await answerIn(shop, "nia", "decline");
  await shop.work();
  expect(await saysIn(shop, "li")).toContain("It was turned down.");
  expect([await stands(order), await isAsked(shop, "maya")]).toEqual(["open", false]);
  await shop.run("order.send", { order, version: 1 });
  await shop.work();
  await answerIn(shop, "maya");
  await shop.work();
  expect(orders()).toHaveLength(1);
});

it("never sends one again that may have gone, until a person says it didn't", async () => {
  const send = shop.send;
  let lines = 0;
  shop.send = async (mail) => {
    await send(mail);
    lines += mail.files === undefined ? 0 : 1;
    if (mail.files !== undefined && lines === 1) {
      throw new Error("The line dropped.");
    }
  };
  const order = await waiting(shop);
  await answerIn(shop, "maya");
  await shop.work();
  shop.pass(DAY);
  await shop.work();
  const { stands: now, unsure } = await viewOf(shop, order);
  expect([now, lines]).toEqual(["unsure", 1]);
  expect(await saysIn(shop, "li")).toContain("may or may not have been sent");
  expect(await change(order, 1, 300)).toMatchObject(REFUSED("may have been"));
  expect(await shop.run("order.send", { order, version: 1 })).toMatchObject(REFUSED("may have"));
  expect(await look(shop)).toEqual([]);
  expect(await shop.run("run.settle", { run: unsure, happened: false })).toMatchObject({
    ok: true,
  });
  await shop.work();
  expect(await stands(order)).toBe("open");
  await shop.run("order.send", { order, version: 1 });
  await shop.work();
  await answerIn(shop, "maya");
  await shop.work();
  expect([lines, await stands(order)]).toEqual([2, "sent"]);
});

it("carries on once a person says that it did go", async () => {
  const send = shop.send;
  shop.send = async (mail) => {
    await send(mail);
    if (mail.files !== undefined) {
      throw new Error("The line dropped.");
    }
  };
  const order = await waiting(shop);
  await answerIn(shop, "maya");
  await shop.work();
  const { unsure } = await viewOf(shop, order);
  await shop.run("run.settle", { run: unsure, happened: true });
  await shop.work();
  expect(await stands(order)).toBe("sent");
  shop.pass(36 * DAY);
  await shop.work();
  expect([orders().length, await stands(order)]).toEqual([1, "checked"]);
});

it("knows an email that was refused didn't go", async () => {
  const send = shop.send;
  shop.send = async (mail) =>
    mail.files === undefined ? send(mail) : Promise.reject(new MailRefused("Postmark said no."));
  const order = await waiting(shop);
  await answerIn(shop, "maya");
  await shop.work();
  expect(await stood(order)).toEqual(["open", saying("Postmark said no.")]);
});

it("suggests nothing for a product with an order open, on its way, or just turned down", async () => {
  const [row] = await look(shop);
  const order = row?.id ?? "";
  shop.pass(DAY);
  expect(await look(shop)).toEqual([]);
  await change(order, 1, 0);
  shop.pass(13 * DAY);
  expect(await look(shop)).toEqual([]);
  shop.pass(2 * DAY);
  const [next] = await look(shop);
  expect(next?.id).not.toBe(order);
  await shop.run("order.send", { order: next?.id, version: 1 });
  await shop.work();
  await answerIn(shop, "maya");
  await shop.work();
  shop.pass(5 * DAY);
  expect(await look(shop)).toEqual([]);
});

it("tells the second of two people that the order changed", async () => {
  const order = await waiting(shop);
  expect(await change(order, 1, 350, "ana")).toMatchObject({ ok: true });
  expect(await saysIn(shop, "li")).toContain("ana@acme.com changed this order");
  expect(await change(order, 1, 250)).toMatchObject(REFUSED("ana@acme.com changed it"));
  expect(await change(order, 2, 255)).toMatchObject(REFUSED("packs of 10"));
  expect(await shop.run("order.list", {}, "sam")).toMatchObject({ ok: false });
});

it("sets itself up in Dipper, and refuses what can't work", async () => {
  const { setup } = answer(Setup, await shop.run("order.setup.get", {}));
  const wrong = { ...setup, send_to: "nobody@acme.com" };
  expect(await shop.run("order.setup.publish", wrong, "omar")).toMatchObject(
    REFUSED("access.yaml"),
  );
  const right = { ...setup, send_to: "maya@acme.com" };
  expect(await shop.run("order.setup.publish", right)).toMatchObject({ ok: false });
  expect(await shop.run("order.setup.publish", right, "omar")).toMatchObject({ ok: true });
  await shop.edit("orders.yaml", "supplier: wooly", "supplier: gone");
  const reports = await validateRepo(shop.as());
  expect(reports.find(({ file }) => file === "orders.yaml")?.problems).toEqual([
    "HOODIE-BLUE comes from gone, which isn't under suppliers.",
  ]);
});

it("can look for what to order each morning, and never send it from a routine", async () => {
  const morning = (name: string, input: object) => ({
    ...{ name: "Reorder", schedule: "0 8 * * 1-5", task: { name, input } },
  });
  expect(await shop.run("routine.create", morning("command:order.suggest", {}))).toMatchObject({
    ok: true,
  });
  const send = morning("command:order.send", { order: "any", version: 1 });
  expect(await shop.run("routine.create", send)).toMatchObject({ error: { code: "forbidden" } });
});
