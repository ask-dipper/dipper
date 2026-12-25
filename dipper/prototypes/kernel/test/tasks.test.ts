import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { mockKlaviyo } from "../connectors/klaviyo/mock.ts";
import { segments } from "../connectors/klaviyo/segments.ts";
import { shopify, type GraphQl, type Shopify } from "../connectors/shopify/client.ts";
import { fakeShopify, orders } from "../connectors/shopify/fake.ts";
import { firstPurchases, type Customer, type Order } from "../connectors/shopify/first-purchases.ts";
import { everyMonday, newCustomerGroups, own } from "../flow.ts";
import { folder } from "../kernel/db.ts";
import { answer, draft, publish, settle } from "../kernel/kernel.ts";
import { Later, Refused, type Call, type Task } from "../kernel/types.ts";
import { label, pretend, type Ask } from "../tasks/label.ts";
import { message } from "../tasks/message.ts";
import { python } from "../tasks/python.ts";
import { join, save } from "../tasks/rows.ts";
import { ANA, asked, clock, go, kitchen, MONDAY, read, stepOf } from "./kit.ts";

const call = (over: Partial<Call> = {}): Call => ({
  id: "r1", person: "ana", now: MONDAY, memo: null, runs: [], result: async () => null, thing: async () => undefined,
  things: async () => [], past: async () => [], save: async () => 1, publish: async () => undefined, ...over,
});
type Week = { count: number; rows: Customer[]; left_out: Record<string, number>; revenue: number; from: string; to: string };
const resultOf = async <T>(task: Task, input: unknown): Promise<T> => {
  const done = await task.run(input as never, call());
  assert.ok("result" in done);
  return done.result as T;
};
const week = async (send: Shopify, at = MONDAY): Promise<Week> =>
  resultOf(firstPurchases(send, async () => undefined), { at: at.toISOString() });
const answering = (list: Order[]): Shopify => async (query): Promise<GraphQl> =>
  query.includes("query Shop") ? { data: { shop: { ianaTimezone: "America/New_York", currencyCode: "USD" } } }
    : { data: { orders: { nodes: list, pageInfo: { hasNextPage: false, endCursor: null } } } };

test("only people who first bought in the week are read, with odd ones counted", async () => {
  const found = await week(fakeShopify(() => MONDAY, { people: 40, throttled: 3 }));
  const who = (person: string): Customer | undefined => found.rows.find(({ customer_id }) => customer_id.endsWith(person));
  assert.deepEqual([found.from, found.to], ["2026-02-23T05:00:00.000Z", "2026-03-02T05:00:00.000Z"]);
  assert.equal(who("twice")?.orders, 2);
  assert.equal(who("phone")?.email, null);
  assert.equal(who("nowhere")?.email, "nowhere@example.com");
  assert.equal(who("nowhere")?.country, null);
  assert.equal(who("free")?.revenue, 0);
  assert.deepEqual(["returning", "cancelled", "tester", "moved", "after"].map(who), Array(5).fill(undefined));
  assert.equal(found.count, 44);
  assert.deepEqual(found.left_out, { no_customer: 1, returning: 2, cancelled: 1, test: 1 });
});

test("a late run still covers its own week, and someone who bought again since is still new", async () => {
  const first = orders(MONDAY, 1).find(({ customer }) => customer?.id.endsWith("p0"));
  assert.ok(first?.customer);
  const customer = { ...first.customer, id: "gid://shopify/Customer/7", numberOfOrders: "2" };
  const later = "2026-03-05T12:00:00Z";
  const list = [{ ...first, customer }, { ...first, customer, id: "other", createdAt: later, processedAt: later }];
  const found = await week(answering(list));
  assert.deepEqual([found.count, found.rows[0]?.orders], [1, 1]); // The later order isn't the week's money.
  const older = await week(answering([{ ...first, customer: { ...customer, numberOfOrders: "3" } }, ...list.slice(1)]));
  assert.deepEqual([older.count, older.left_out["returning"]], [0, 1]);
});

test("an order seen on two pages counts once, and long orders are read to the end", async () => {
  const first = orders(MONDAY, 1).find(({ customer }) => customer?.id.endsWith("p0"));
  assert.ok(first);
  const line = first.lineItems.nodes[0];
  assert.ok(line);
  const long = { ...first, lineItems: { nodes: Array(10).fill({ ...line, quantity: 1 }), pageInfo: { hasNextPage: true, endCursor: "x" } } };
  const send: Shopify = async (query, variables) => query.includes("query MoreLines")
    ? { data: { order: { lineItems: { nodes: [{ ...line, quantity: 5 }], pageInfo: { hasNextPage: false, endCursor: null } } } } }
    : answering([long, long])(query, variables);
  const found = await week(send);
  assert.deepEqual([found.count, found.rows[0]?.items], [1, 15]);
});

test("Shopify's refusals are said plainly, and its bad moments are tried again", async () => {
  const says = (body: GraphQl): Shopify => async () => body;
  const error = (code: string): GraphQl => ({ data: null, errors: [{ message: "x", extensions: { code } }] });
  await assert.rejects(week(says(error("ACCESS_DENIED"))), (e) => e instanceof Refused && /read_orders/.test(e.message));
  await assert.rejects(week(says(error("INTERNAL_SERVER_ERROR"))), Later);
  await assert.rejects(week(says(error("THROTTLED"))), Later);
  await assert.rejects(week(says({ data: {}, extensions: { search: [{ warnings: [{}] }] } })), /date filter/);
  const key = "shpat_secret";
  const http = async (status: number, headers = {}): Promise<unknown> => {
    const fake = mock.method(globalThis, "fetch", async () => new Response("{}", { status, headers }));
    try { return await shopify({ domain: "a.myshopify.com", key })("q", {}).catch((e: unknown) => e); } finally { fake.mock.restore(); }
  };
  for (const [status, kind] of [[401, Refused], [403, Refused], [404, Refused], [429, Later], [503, Later]] as const) {
    const found = await http(status, { "retry-after": "7" });
    assert.ok(found instanceof kind, String(status));
    assert.ok(!String((found as Error).message).includes(key));
  }
  assert.equal(((await http(429, { "retry-after": "7" })) as Later).ms, 7000);
  assert.throws(() => shopify({ domain: "evil.com/a.myshopify.com", key }), Refused);
});

test("the grouping copes with people who are all alike, all but alike, and missing places", async () => {
  const person = { revenue: 10, items: 1, discount_share: 0, product_type: "Mug", top_product: "Mug", country: null, region: null };
  const rows = Array.from({ length: 25 }, (_, index) => ({ ...person, customer_id: String(index) }));
  type Groups = { groups: { cluster: string; size: number }[]; rows: unknown[]; warnings: string[] };
  const group = async (data: unknown[]): Promise<Groups> => resultOf(python, { name: "group_customers", rows: data });
  const [same, almost, refund] = await Promise.all([
    group(rows), group(rows.map((row, index) => index === 0 ? { ...row, revenue: 5000 } : row)),
    group(rows.map((row, index) => ({ ...row, revenue: index - 3, items: index % 4 }))),
  ]);
  assert.deepEqual([same.groups.length, same.groups[0]?.size, same.rows.length], [1, 25, 25]);
  assert.equal(almost.groups.reduce((total, { size }) => total + size, 0), 25);
  assert.equal(refund.rows.length, 25);
  await assert.rejects(resultOf(python, { name: "nope", rows }), Refused);
});

test("Dipper's names are checked before anything uses them", async () => {
  const groups = [{ cluster: "Cluster 1" }, { cluster: "Cluster 2" }];
  const name = async (words: string): Promise<{ labels: { label: string }[] }> => resultOf(label(async () => words), { about: "x", groups });
  const [a, b] = [{ cluster: "Cluster 1", label: "Gifters", why: "" }, { cluster: "Cluster 2", label: "Splurgers", why: "" }];
  assert.equal((await name(`Here you go:\n\`\`\`json\n${JSON.stringify([b, a])}\n\`\`\``)).labels.length, 2);
  await assert.rejects(name("I can't do that."), /wasn't a list/);
  await assert.rejects(name(JSON.stringify([a])), /every group exactly once/);
  await assert.rejects(name(JSON.stringify([a, a])), /every group exactly once/);
  await assert.rejects(name(JSON.stringify([a, { ...b, label: "gifters" }])), /same name/);
  await assert.rejects(name(JSON.stringify([a, { ...b, label: "x".repeat(99) }])), /wrong shape/);
});

test("saving the same people twice is one row each, new columns are added, and odd values are safe", async () => {
  const db = folder();
  const table = save(db);
  const put = async (rows: unknown[]): Promise<{ added: number }> => resultOf(table, { table: "t", key: "customer_id", rows });
  assert.equal((await put([{ customer_id: "1", email: "a@x.com", n: 1 }, { customer_id: "2", email: null, n: 2 }])).added, 2);
  assert.equal((await put([{ customer_id: "2", email: "'); drop table saved.t; --", n: 3, extra: "x" }])).added, 0);
  const rows = await db.query("SELECT customer_id, n, extra FROM saved.t ORDER BY 1");
  assert.deepEqual(rows, [{ customer_id: "1", n: 1, extra: null }, { customer_id: "2", n: 3, extra: "x" }]);
  await assert.rejects(put([{ customer_id: "3" }, { customer_id: "3" }]), /different value/);
  await assert.rejects(put([{ customer_id: "3", 'a" int; --': 1 }]), /column name/);
});

async function monday(people: number, ask: Ask = pretend) {
  const time = clock();
  const base = await kitchen([], time);
  const mail: string[] = [];
  const all = [firstPurchases(fakeShopify(() => time.at, { people, throttled: 0 })), python, join, ...own, save(base.db),
    segments(mockKlaviyo(base.db)), label(ask), message(base.db, (title, body) => mail.push(`${title}\n${body}`))];
  for (const each of all) (base.tasks as Map<string, Task>).set(each.name, each);
  await publish(base, "workflow", "new-customer-groups", await draft(base, "ana", { kind: "workflow", name: "new-customer-groups", body: newCustomerGroups }));
  const id = await go(base, "workflow.run", { name: "new-customer-groups", input: { at: MONDAY.toISOString() } });
  const on = async (): Promise<void> => { for (let round = 0; round < 6; round += 1) { await settle(base); time.pass(40_000); } };
  await on();
  return Object.assign(base, { mail, id, on });
}

test("a quiet week sends and saves nothing, and still tells the person", async () => {
  const k = await monday(3);
  assert.equal((await read(k, k.id)).state, "done");
  assert.match(k.mail.join(), /^7 new customers[^]*too few to group, so nothing was sent or saved/);
  assert.deepEqual([(await asked(k)).length, k.mail.length], [0, 1]);
});

test("no to Klaviyo saves nothing after it, and emails stay out of what the model sees", async () => {
  const seen: string[] = [];
  const k = await monday(60, async (words, data) => { seen.push(data); return pretend(words, data); });
  const [question] = await asked(k);
  assert.match(question?.question?.words ?? "", /Send 63 customers[^]*1 without an email/);
  assert.ok(seen.length === 1 && !seen[0]?.includes("@") && !seen[0]?.includes("customer_id"));
  await answer(k, ANA, question?.id ?? "", { yes: false, seen: question?.question?.seen ?? "" });
  await k.on();
  assert.match((await read(k, k.id)).error ?? "", /klaviyo: You said no/);
  assert.equal(await stepOf(k, "saved"), undefined);
});

test("what Klaviyo would get has every reachable person once, in a segment that looks for them", async () => {
  const k = await monday(60);
  for (let round = 0; round < 2; round += 1) {
    const [question] = await asked(k);
    await answer(k, ANA, question?.id ?? "", { yes: true, seen: question?.question?.seen ?? "" });
    await k.on();
  }
  assert.equal((await read(k, k.id)).state, "done");
  const sent = await k.db.query("SELECT path, body FROM klaviyo_outbox ORDER BY key") as unknown as { path: string; body: any }[];
  const people = sent.filter(({ path }) => path.includes("import")).flatMap(({ body }) => body.data.attributes.profiles.data);
  const wanted = new Set(people.map((each) => each.attributes.properties.dipper_first_purchase_group));
  const rules = sent.filter(({ path }) => path === "/api/segments").map(({ body }) => body.data.attributes.definition.condition_groups[0].conditions[0].filter.value);
  assert.equal(new Set(people.map((each) => each.attributes.email)).size, 63);
  assert.deepEqual(new Set(rules), wanted);
  const [table] = await k.db.query("SELECT count(*)::int AS n, count(DISTINCT label)::int AS labels FROM saved.new_customer_groups");
  assert.deepEqual(table, { n: 64, labels: wanted.size });
});

test("Dipper giving bad names every time ends the run and sends nothing", async () => {
  const k = await monday(60, async () => "no");
  assert.match((await read(k, k.id)).error ?? "", /names: Dipper's answer wasn't a list/);
  assert.equal((await asked(k)).length, 0);
});

test("the routine is for Monday at nine", () => {
  assert.deepEqual(everyMonday("UTC").weekly, { weekday: 1, hour: 9, minute: 0, timezone: "UTC" });
});
