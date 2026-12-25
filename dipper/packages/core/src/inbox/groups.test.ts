import { beforeEach, expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { QuickReply } from "../ai-calls/quick-writer.ts";
import type { Context } from "../command.ts";
import { ACCESS, SALES, clientRepo } from "../test/client-repo.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { cubeReply } from "../test/fake-cube.ts";
import { answer } from "../test/result.ts";
import { renameInMessage } from "./rename.ts";
import { InboxItem, InboxList } from "./schema.ts";

const cube = salesCube();
const cost = {
  inputTokens: 18,
  outputTokens: 9,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.01,
};
let maya: Context;
let sam: Context;
let ana: Context;
let plan: unknown;
let seen: string[];
/** What the model was told was wrong, one for each request. */
let problems: (string | undefined)[];
/** What the model answers first, before it answers with the plan. */
let replies: (Partial<QuickReply> | { refused: string })[];
const all = ["@omar", "@ana"];
const query = { kind: "query", query: { measures: ["orders.count"] } };
const table = (n: number) =>
  cubeReply([{ "orders.count": String(n) }], { measures: { "orders.count": "Orders" } });

beforeEach(async () => {
  const repo = await clientRepo(false);
  const stores = memoryStores((error) => {
    throw error;
  });
  seen = [];
  problems = [];
  replies = [];
  plan = query;
  const as = (name: string): Context => ({
    ...cube.as(`${name}@acme.com`, repo),
    ...stores,
    libraryDir: repo,
    quickWriter: {
      model: "faux/one",
      ask: async ({ data, problem }) => {
        seen.push(data);
        problems.push(problem);
        const reply = replies.shift() ?? { value: { reply: plan } };
        return Promise.resolve({ usage: cost, hostKey: false, ...reply });
      },
    },
  });
  maya = as("maya");
  sam = as("sam");
  ana = as("ana");
});

const send = async (text: string, to = all, other = {}) =>
  answer(InboxItem, await runCommand("inbox.send", { to, text, ...other }, maya));
const add = async ({ id, version }: InboxItem, people: string[], confirmHistory = true) =>
  runCommand("inbox.add", { id, version, people, confirmHistory }, maya);

it("people can be added only after confirming the exact history, and a mention never shares it silently", async () => {
  const item = await send("Already discussed", ["@sam"]);
  expect((await add(item, ["@ana"], false)).ok).toBe(false);
  expect(
    await runCommand("inbox.send", { to: ["@sam"], text: "Ask @ana", id: item.id }, maya),
  ).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect((await runCommand("inbox.get", { id: item.id }, ana)).ok).toBe(false);
  const reply = await send("Follow up", ["@sam"], { id: item.id });
  expect((await add(item, ["@ana"])).ok).toBe(false);
  expect((await add(reply, ["@ana"])).ok).toBe(true);
  const added = answer(InboxItem, await runCommand("inbox.get", { id: item.id }, ana));
  expect(added.messages.slice(0, 2).map((m) => m.text)).toEqual(["Already discussed", "Follow up"]);
  expect(added.unread).toBe(true);
  expect(
    (await runCommand("inbox.send", { id: item.id, to: ["@maya"], text: "Stale audience" }, sam))
      .ok,
  ).toBe(false);
  expect(seen).toEqual([]);
});

it("a group query exposes only the common catalog, confirms every result, and charges the asker", async () => {
  cube.replies.push(...[42, 42, 42, 42].map(table));
  const group = await send("@Dipper how many orders?");
  expect(seen).toHaveLength(1);
  expect(seen[0]).not.toContain("orders.cogs");
  expect(seen[0]).toContain("orders.count");
  expect(cube.queries).toHaveLength(4);
  expect(group.messages.at(-1)?.author).toBe("Dipper");
  expect(group.messages.at(-1)?.text).toContain("42");
  expect(await maya.ledger?.spend("2026-11")).toMatchObject([{ person: "maya@acme.com", runs: 1 }]);
  expect(JSON.stringify(answer(InboxList, await runCommand("inbox.list", {}, ana)))).not.toContain(
    "Orders: 42",
  );
});

it("formats group answers like the app only after everyone’s unrounded values agree", async () => {
  plan = { kind: "query", query: { measures: ["orders.cogs"] } };
  const costRow = (value: string) => ({
    annotation: {
      measures: {
        "orders.cogs": {
          type: "number",
          title: "Orders Cost",
          shortTitle: "Cost",
          format: "currency",
        },
      },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.cogs": value }],
  });
  cube.replies.push(...["71552.10", "71552.10", "71552.10"].map(costRow));
  const shared = await send("@Dipper costs?", ["@sam"]);
  expect(shared.messages.at(-1)?.text).toBe("Cost: $71,552");
  cube.replies.push(...["71552.10", "71552.10", "71552.11"].map(costRow));
  const hidden = await send("@Dipper costs?", ["@sam"]);
  expect(hidden.messages.at(-1)?.text).toContain("everyone");
  expect(JSON.stringify(hidden)).not.toMatch(/71,?552/);
});

it("uses full titles when two measures in the same answer have the same short name", async () => {
  plan = { kind: "query", query: { measures: ["orders.count", "orders.cogs"] } };
  const row = {
    annotation: {
      measures: {
        "orders.count": { type: "number", title: "Order count", shortTitle: "Total" },
        "orders.cogs": {
          type: "number",
          title: "Order cost",
          shortTitle: "Total",
          format: "currency",
        },
      },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.count": "1250", "orders.cogs": "21510" }],
  };
  cube.replies.push(row, row, row);
  const reply = await send("@Dipper order count and cost?", ["@sam"]);
  expect(reply.messages.at(-1)?.text).toBe("Order count: 1,250 · Order cost: $21,510");
});

it("a hidden measure and a non-monotone row result are never disclosed, even if the planner asks", async () => {
  plan = { kind: "query", query: { measures: ["orders.cogs"] } };
  expect((await send("@dipper costs?")).messages.at(-1)?.text).toContain("everyone");
  expect(cube.queries).toHaveLength(0);
  plan = query;
  cube.replies.push(...[34251, 34251, 65].map(table));
  const mixed = await send("@Dipper count");
  expect(mixed.messages.at(-1)?.text).toContain("everyone");
  expect(JSON.stringify(mixed)).not.toMatch(/34,?251/);
});

it("access changes hide an earlier data reply and a new participant must pass the same proof", async () => {
  plan = { kind: "query", query: { measures: ["orders.cogs"] } };
  const row = cubeReply([{ "orders.cogs": "65001" }], { measures: { "orders.cogs": "Cost" } });
  cube.replies.push(row, row, row);
  const before = await send("@Dipper costs?", ["@sam"]);
  expect(before.messages.at(-1)?.text).toContain("65,001");
  expect((await add(before, ["@ana"])).ok).toBe(false);
  await writeFile(
    join(maya.repoDir, "access.yaml"),
    ACCESS.replace(
      "sam@acme.com, role: viewer, groups: [finance]",
      "sam@acme.com, role: viewer, groups: [marketing]",
    ),
  );
  const after = answer(InboxItem, await runCommand("inbox.get", { id: before.id }, sam));
  expect(JSON.stringify(after)).not.toMatch(/65,?001/);
  expect(JSON.stringify(after)).not.toContain("orders.cogs");
});

it("a group change is only a named proposal, and a planner cannot run arbitrary commands", async () => {
  plan = { kind: "request", commands: [{ command: "pin.add", input: { app: "sales" } }] };
  const item = await send("@Dipper pin this", ["@sam", "@omar"]);
  expect(item.messages.at(-1)?.request).toMatchObject({ state: "pending", to: "maya@acme.com" });
  expect(await maya.homeDesks?.pins.list("maya@acme.com")).toHaveLength(0);
  plan = {
    kind: "request",
    commands: [{ command: "inbox.send", input: { to: ["@ana"], text: "Leaked" } }],
  };
  const denied = await send("@Dipper share", ["@sam", "@omar"]);
  expect(denied.messages.at(-1)?.request).toBeUndefined();
  expect(await ana.inbox?.list("ana@acme.com")).toHaveLength(0);
});

it("rechecks the current model policy even when the people have not changed", async () => {
  plan = { kind: "query", query: { measures: ["orders.cogs"] } };
  const row = cubeReply([{ "orders.cogs": "71552" }], { measures: { "orders.cogs": "Cost" } });
  cube.replies.push(row, row, row);
  const before = await send("@Dipper costs?", ["@sam"]);
  expect(before.messages.at(-1)?.text).toContain("71,552");
  cube.members.delete("finance");
  const after = answer(InboxItem, await runCommand("inbox.get", { id: before.id }, sam));
  expect(JSON.stringify(after)).not.toMatch(/71,?552/);
});

it("adding or retitling a restricted app never gives a new reader the generated request details", async () => {
  plan = { kind: "request", commands: [{ command: "pin.add", input: { app: "sales" } }] };
  const item = await send("@Dipper pin", ["@sam"]);
  const message = item.messages.at(-1);
  expect(message?.request?.description).toContain("Weekly sales");
  expect((await add(item, ["@ana"])).ok).toBe(false);
  await writeFile(
    join(maya.repoDir, "apps", "sales", "app.yaml"),
    SALES.replace("Weekly sales", "Revised sales").replace(
      "groups: [finance]",
      "groups: [marketing]",
    ),
  );
  const allow = { id: item.id, message: message?.id, version: item.version, decision: "allow" };
  const changed = answer(InboxItem, await runCommand("inbox.answer", allow, maya));
  expect(changed.messages.at(-1)?.request?.state).toBe("changed");
  expect(changed.messages.at(-1)?.request?.description).toContain("Revised sales");
  const restricted = answer(InboxItem, await runCommand("inbox.get", { id: item.id }, sam));
  expect(JSON.stringify(restricted)).not.toContain("Revised sales");
  expect(restricted.messages.at(-1)?.request).toBeUndefined();
});

function chartCatalog() {
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", title: "Orders" },
    { name: "orders.placed", kind: "dimension", type: "time" },
  ]);
  cube.cubeMeta.set("orders", { date: "placed" });
}
const graph = {
  kind: "chart",
  measure: "orders.count",
  from: "2026-11-01",
  to: "2026-11-30",
  granularity: "day",
} as const;
it("a chart from Dipper checks every participant, stores no rows, and requires current access to reopen", async () => {
  chartCatalog();
  plan = graph;
  cube.replies.push(...[84152371, 84152371, 84152371, 84152371].map(table));
  const item = await send("@Dipper could you draw a chart of November orders?");
  const message = item.messages.at(-1);
  expect(message?.attachments).toEqual([{ ...graph, date: "orders.placed", title: "Orders" }]);
  expect(JSON.stringify(message)).not.toMatch(/84,?152,?371/);
  expect(message?.query).toBeUndefined();
  expect(cube.queries).toHaveLength(4);
  const lookup = { id: item.id, message: message?.id, attachment: 0 };
  cube.replies.push(table(52));
  expect(await runCommand("inbox.chart", lookup, ana)).toMatchObject({ ok: true });
  expect(cube.queries.at(-1)).toMatchObject({
    measures: ["orders.count"],
    timeDimensions: [
      { dimension: "orders.placed", dateRange: [graph.from, graph.to], granularity: "day" },
    ],
  });
  cube.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  expect((await runCommand("inbox.chart", lookup, ana)).ok).toBe(false);
  const hidden = answer(InboxItem, await runCommand("inbox.get", { id: item.id }, ana));
  expect(hidden.messages.at(-1)?.text).toContain("Access changed");
  expect(hidden.messages.at(-1)?.attachments).toBeUndefined();
});

it("a shared chart and Dipper's answers keep working once what they show has a new name", async () => {
  chartCatalog();
  const mine = { ...graph, date: "orders.placed", title: "Orders" };
  const text = "Is orders.count right?";
  const shared = await send(text, ["@ana"], { attachments: [mine] });
  plan = graph;
  cube.replies.push(...[52, 52, 52, 52].map(table));
  const drawn = await send("@Dipper could you draw a chart of November orders?");
  plan = query;
  cube.replies.push(...[42, 42, 42, 42].map(table));
  const told = await send("@Dipper how many orders?");
  await send("Nothing here names a metric", ["@ana"]);

  const names: Record<string, string> = {
    "orders.count": "purchases.total",
    "orders.placed": "purchases.placed",
  };
  const swap = (value: string) =>
    value.replaceAll(/orders\.(?:count|placed)/gu, (name) => names[name] ?? name);
  expect(await maya.inbox?.rewrite((message) => renameInMessage(message, swap))).toBe(3);

  cube.members.set("everyone", [
    { name: "purchases.total", kind: "measure", title: "Orders", shortTitle: "Orders" },
    { name: "purchases.placed", kind: "dimension", type: "time" },
  ]);
  cube.cubeMeta.set("purchases", { date: "placed" });
  const now = async ({ id }: InboxItem) =>
    answer(InboxItem, await runCommand("inbox.get", { id }, ana));
  const chart = { ...mine, measure: "purchases.total", date: "purchases.placed" };
  const first = await now(shared);
  expect(first).toMatchObject({ version: shared.version, messages: [{ text }] });
  expect(first.messages[0]?.attachments).toEqual([chart]);
  expect((await now(drawn)).messages.at(-1)?.attachments).toEqual([chart]);
  expect((await now(told)).messages.at(-1)?.text).toContain("42");
});

it("no chart for incompatible access, invalid dates, model-supplied labels or differing results", async () => {
  chartCatalog();
  for (const bad of [
    { measure: "orders.cogs" },
    { from: "2026-02-30" },
    { title: "My own title" },
    { from: "2026-12-01" },
  ]) {
    plan = { ...graph, ...bad };
    expect((await send("@Dipper give me a chart")).messages.at(-1)?.attachments).toBeUndefined();
  }
  expect(cube.queries).toHaveLength(0);
  plan = graph;
  cube.replies.push(table(42), table(135));
  expect((await send("@Dipper orders as a chart")).messages.at(-1)?.attachments).toBeUndefined();
});

it("a direct chart request works without a model, and adding someone rechecks the complete series", async () => {
  chartCatalog();
  maya = { ...maya, quickWriter: undefined };
  cube.replies.push(...[52, 52, 52].map(table));
  const item = await send("@Dipper chart orders for the last 7 days", ["@sam"]);
  expect(item.messages.at(-1)?.attachments).toMatchObject([
    { kind: "chart", title: "Orders", measure: "orders.count", date: "orders.placed" },
  ]);
  expect(seen).toEqual([]);
  cube.replies.push(...[52, 52, 52, 53].map(table));
  expect((await add(item, ["@ana"])).ok).toBe(false);
  cube.replies.push(...[52, 52, 52, 52].map(table));
  expect((await add(item, ["@ana"])).ok).toBe(true);
  const view = answer(InboxItem, await runCommand("inbox.get", { id: item.id }, ana));
  expect(view.messages[1]?.attachments?.[0]?.kind).toBe("chart");
});

it("uses the workspace week start and a unique alias in the chart command, share checks and reader query", async () => {
  chartCatalog();
  cube.members.set("everyone", [
    {
      name: "orders.count",
      kind: "measure",
      title: "Orders Orders",
      shortTitle: "Orders",
      meta: { aliases: ["Order count"] },
    },
    { name: "orders.placed", kind: "dimension", type: "time", granularities: ["week_sunday"] },
  ]);
  maya = {
    ...maya,
    quickWriter: undefined,
    weekStart: "sunday",
    now: () => new Date("2026-12-24T14:00:00Z"),
  };
  const result = cubeReply([{ "orders.count": "52" }], {
    measures: { "orders.count": "Orders Orders" },
  });
  cube.replies.push(result, result, result, result);
  const item = await send("@Dipper chart order count by week for the last 14 days", ["@sam"]);
  const message = item.messages.at(-1);
  expect(message?.attachments).toMatchObject([
    { title: "Orders", granularity: "week", from: "2026-12-11", to: "2026-12-24" },
  ]);
  expect(
    (
      await runCommand(
        "inbox.chart",
        { id: item.id, message: message?.id, attachment: 0 },
        { ...sam, weekStart: "sunday" },
      )
    ).ok,
  ).toBe(true);
  expect(cube.queries).toHaveLength(4);
  for (const request of cube.queries) {
    expect(request).toMatchObject({ timeDimensions: [{ granularity: "week_sunday" }] });
  }
  const clarification = await send("@Dipper chart an unknown metric");
  expect(clarification.messages.at(-1)?.text).toContain("metric");
});

it("asks once more when the answer has the wrong shape, and counts both requests", async () => {
  replies = [{ value: { reply: { kind: "query", sql: "SELECT 1" } } }];
  cube.replies.push(...[42, 42, 42].map(table));
  const item = await send("@Dipper how many orders?", ["@sam"]);
  expect(item.messages.at(-1)?.text).toContain("42");
  expect(problems).toHaveLength(2);
  expect(problems[0]).toBeUndefined();
  expect(problems[1]).toContain("one of the objects");
  expect(await maya.ledger?.spend("2026-11")).toMatchObject([{ person: "maya@acme.com", runs: 2 }]);
});

it("says it can't answer now when the model or a limit is why, never that the data is private", async () => {
  const wrong = { value: { reply: "42" } };
  const cases: { first: typeof replies; asked: number }[] = [
    { first: [wrong, {}], asked: 2 },
    { first: [{ failed: true }], asked: 1 },
    { first: [{ refused: "The host's limit is reached." }], asked: 1 },
  ];
  for (const { first, asked } of cases) {
    replies = first;
    seen = [];
    const item = await send("@Dipper how many orders?", ["@sam"]);
    expect(item.messages.at(-1)?.text).toBe(
      "I can’t answer here right now. Your message was delivered.",
    );
    expect(seen).toHaveLength(asked);
  }
  maya = { ...maya, caps: { ceilingUsd: 0.001, people: {} } };
  seen = [];
  const item = await send("@Dipper how many orders?", ["@sam"]);
  expect(item.messages.at(-1)?.text).toContain("can’t answer here right now");
  expect(seen).toEqual([]);
});
