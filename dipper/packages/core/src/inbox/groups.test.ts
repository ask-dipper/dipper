import { beforeEach, expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { ACCESS, SALES, clientRepo } from "../commands/client-repo.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { cubeReply } from "../test/fake-cube.ts";
import { answer } from "../test/result.ts";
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
  plan = query;
  const as = (name: string): Context => ({
    ...cube.as(`${name}@acme.com`, repo),
    ...stores,
    libraryDir: repo,
    inboxWriter: {
      model: "faux/one",
      plan: async (data: string) => {
        seen.push(data);
        return Promise.resolve({ text: JSON.stringify(plan), usage: cost, hostKey: false });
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

it("a hidden measure and a non-monotone row result are never disclosed, even if the planner asks", async () => {
  plan = { kind: "query", query: { measures: ["orders.cogs"] } };
  expect((await send("@dipper costs?")).messages.at(-1)?.text).toContain("everyone");
  expect(cube.queries).toHaveLength(0);
  plan = query;
  cube.replies.push(...[34251, 34251, 65].map(table));
  const mixed = await send("@Dipper count");
  expect(mixed.messages.at(-1)?.text).toContain("everyone");
  expect(JSON.stringify(mixed)).not.toContain("34251");
});

it("access changes hide an earlier data reply and a new participant must pass the same proof", async () => {
  plan = { kind: "query", query: { measures: ["orders.cogs"] } };
  const row = cubeReply([{ "orders.cogs": "65001" }], { measures: { "orders.cogs": "Cost" } });
  cube.replies.push(row, row, row);
  const before = await send("@Dipper costs?", ["@sam"]);
  expect(before.messages.at(-1)?.text).toContain("65001");
  expect((await add(before, ["@ana"])).ok).toBe(false);
  await writeFile(
    join(maya.repoDir, "access.yaml"),
    ACCESS.replace(
      "sam@acme.com, role: viewer, groups: [finance]",
      "sam@acme.com, role: viewer, groups: [marketing]",
    ),
  );
  const after = answer(InboxItem, await runCommand("inbox.get", { id: before.id }, sam));
  expect(JSON.stringify(after)).not.toContain("65001");
  expect(JSON.stringify(after)).not.toContain("orders.cogs");
});

it("a group change is only a named proposal, and a planner cannot run arbitrary commands", async () => {
  plan = { kind: "request", commands: [{ command: "pin.add", input: { app: "sales" } }] };
  const item = await send("@Dipper pin this", ["@sam", "@omar"]);
  expect(item.messages.at(-1)?.request).toMatchObject({ state: "pending", to: "maya@acme.com" });
  expect(await maya.pins?.list("maya@acme.com")).toHaveLength(0);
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
  expect(before.messages.at(-1)?.text).toContain("71552");
  cube.members.delete("finance");
  const after = answer(InboxItem, await runCommand("inbox.get", { id: before.id }, sam));
  expect(JSON.stringify(after)).not.toContain("71552");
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
