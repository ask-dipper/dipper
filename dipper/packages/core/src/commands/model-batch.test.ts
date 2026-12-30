// Publishing drafts that rely on each other in one commit, over a made-up client repo and a fake
// Cube.
import { writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { resultOf } from "../calls/command.ts";
import { storeOf } from "../drafts/store.ts";
import type { MetricDraft } from "../metrics/draft.ts";
import { planMetric } from "../metrics/plan.ts";
import { METRIC_DRAFTS } from "../metrics/stored.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import {
  authorIn,
  BIG,
  ordersIn,
  repoWithModel,
  resetCube,
  reviewed,
} from "../test/metric-repo.ts";
import { memoryStores } from "../stores.ts";
import { fail } from "../test/databases.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { MAYA, publish, workspaceOf } from "../test/note-cases.ts";
import { commitAll, logOf } from "../test/client-repo.ts";
import { planOptionsWithDrafts } from "./model-batch.ts";

const fake = fakeCube(resetCube);
const SHARE = {
  cube: "orders",
  title: "Big share",
  description: "Share of orders over $200.",
  type: "number",
  sql: "{big_orders} / NULLIF({count}, 0)",
  format: "percent",
  better: "higher",
};
const LARGE = {
  cube: "orders",
  title: "Large",
  description: "Orders over $300.",
  sql: "{CUBE}.order_value > 300",
};
// The share comes first, though it reads the metric after it.
const DRAFTS = [
  { kind: "metric", name: "orders.big_share", version: 1 },
  { kind: "segment", name: "orders.large", version: 1 },
  { kind: "metric", name: "orders.big_orders", version: 1 },
];

/** The model, with the column the drafts read reviewed on each cube. */
async function reviewedRepo(): Promise<string> {
  const repoDir = await repoWithModel();
  for (const cube of ["orders", "products"]) {
    await reviewed(repoDir, cube, [{ name: "order_value", pii: false }]);
  }
  return repoDir;
}

async function drafted(): Promise<Context> {
  const who = authorIn(fake, "omar@acme.com", await reviewedRepo());
  resultOf(await runCommand("metric.draft", BIG, who));
  resultOf(await runCommand("metric.draft", SHARE, who));
  resultOf(await runCommand("segment.draft", LARGE, who));
  fake.draftMembers.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.big_orders", kind: "measure" },
    { name: "orders.big_share", kind: "measure" },
    { name: "orders.large", kind: "segment" },
  ]);
  return who;
}

it("runs each draft in Cube, then publishes them in one commit and removes them", async () => {
  const who = await drafted();
  const before = await logOf(who.repoDir);
  fake.replies.push(cubeReply([]), cubeReply([]), cubeReply([]));
  expect(resultOf(await runCommand("draft.publish", { drafts: DRAFTS }, who))).toMatchObject({
    published: [
      { name: "orders.big_orders" },
      { name: "orders.big_share" },
      { name: "orders.large" },
    ],
  });
  expect(fake.queries).toMatchObject([
    { measures: ["orders.big_orders"] },
    { measures: ["orders.big_share"] },
    { measures: ["orders.count"], segments: ["orders.large"] },
  ]);
  expect(await logOf(who.repoDir)).toEqual([
    'omar@acme.com: Add metric "Big orders"; Add metric "Big share"; Add segment "Large"',
    ...before,
  ]);
  const text = await ordersIn(who.repoDir);
  for (const name of ["big_orders", "big_share", "large"]) {
    expect(text).toContain(`name: ${name}`);
  }
  expect(resultOf(await runCommand("draft.list", {}, who))).toEqual([]);
});

const BIG_ITEM = { kind: "metric", name: "orders.big_orders", version: 1 };

it("leaves a definition that shares a metric's name alone, and doesn't mention it", async () => {
  const who = await drafted();
  const stores = { ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() };
  await writeFile(join(who.repoDir, "dipper.config.yaml"), "timezone: America/New_York\n");
  await commitAll(who.repoDir, "Set timezone");
  const notes = await workspaceOf(who.repoDir, fake, { stores }).as(MAYA);
  resultOf(await runCommand("subject.initialize", {}, notes));
  const note = await publish(notes, {
    title: "Big orders",
    aliases: ["whales"],
    text: "Orders over $100, per the launch meeting.",
  });
  // A legacy file left behind after the database update isn't an instruction to retire the note.
  const file = join(who.repoDir, "terms/big.md");
  const definition = "---\ntype: term\ntitle: Big orders\n---\n\nLarge orders.\n";
  await mkdir(join(who.repoDir, "terms"));
  await writeFile(file, definition);
  await commitAll(who.repoDir, "Define big orders");
  const before = await logOf(who.repoDir);
  fake.replies.push(cubeReply([]));
  const published = resultOf(
    await runCommand("draft.publish", BIG_ITEM, { ...who, notes: stores.notes, signsIn: true }),
  );
  expect(published).toMatchObject({ name: BIG_ITEM.name, warnings: [] });
  expect(published).not.toHaveProperty("retires");
  expect(await readFile(file, "utf8")).toBe(definition);
  expect(
    resultOf(await runCommand("context.search", { type: "note", grep: ["-il", "whales"] }, notes)),
  ).toMatchObject({ items: [{ id: `note:${note.id}`, revision: note.revision }] });
  expect(await logOf(who.repoDir)).toEqual(['omar@acme.com: Add metric "Big orders"', ...before]);
  expect(await runCommand("draft.get", { kind: "metric", name: BIG_ITEM.name }, who)).toMatchObject(
    { ok: false, error: { code: "not_found" } },
  );
});

const PRODUCTS = "model/cubes/products.yml";

/** Drafts that change two cubes' files. */
async function draftedInTwo() {
  const who = await drafted();
  const value = { cube: "products", name: "value", title: "Order value" };
  const column = { column: "order_value", type: "number" };
  resultOf(await runCommand("dimension.draft", { ...value, ...column }, who));
  fake.draftMembers.get("everyone")?.push({ name: "products.value", kind: "dimension" });
  const drafts = [...DRAFTS, { kind: "dimension", name: "products.value", version: 1 }];
  return { who, drafts, before: await logOf(who.repoDir) };
}

it("publishes all affected cubes together", async () => {
  const { who, drafts, before } = await draftedInTwo();
  fake.replies.push(...drafts.map(() => cubeReply([])));
  expect(resultOf(await runCommand("draft.publish", { drafts }, who))).toMatchObject({
    published: [
      { name: BIG_ITEM.name },
      { name: "orders.big_share" },
      { name: "orders.large" },
      { name: "products.value" },
    ],
  });
  expect(await ordersIn(who.repoDir)).toContain("name: big_orders");
  expect(await readFile(join(who.repoDir, PRODUCTS), "utf8")).toContain("name: value");
  expect(await logOf(who.repoDir)).toEqual([
    'omar@acme.com: Publish 4 drafts: Add metric "Big orders", Add metric "Big share" and 2 more',
    ...before,
  ]);
  expect(resultOf(await runCommand("draft.list", {}, who))).toEqual([]);
});

it("retains drafts if another cube they change is edited while Cube checks them", async () => {
  const { who, drafts, before } = await draftedInTwo();
  const model = await ordersIn(who.repoDir);
  const file = join(who.repoDir, PRODUCTS);
  const changed = `${await readFile(file, "utf8")}# Checked by hand.\n`;
  fake.replies.push(cubeReply([]), cubeReply([]), cubeReply([]), () => {
    writeFileSync(file, changed);
    return cubeReply([]);
  });
  expect(await runCommand("draft.publish", { drafts }, who)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await ordersIn(who.repoDir)).toBe(model);
  expect(await readFile(file, "utf8")).toBe(changed);
  expect(await logOf(who.repoDir)).toEqual(before);
  expect(resultOf(await runCommand("draft.list", {}, who))).toHaveLength(4);
});

it("publishes nothing when a draft is discarded while Cube checks them", async () => {
  const who = await drafted();
  const model = await ordersIn(who.repoDir);
  const before = await logOf(who.repoDir);
  fake.replies.push(cubeReply([]), cubeReply([]), () => {
    void storeOf(METRIC_DRAFTS.store(who)).update("orders.big_orders", 1, null);
    return cubeReply([]);
  });
  expect(await runCommand("draft.publish", { drafts: DRAFTS }, who)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await ordersIn(who.repoDir)).toBe(model);
  expect(await logOf(who.repoDir)).toEqual(before);
  expect(resultOf(await runCommand("draft.list", {}, who))).toMatchObject([
    { name: "orders.big_share" },
    { name: "orders.large" },
  ]);
});

const calculated = (name: string, sql: string): MetricDraft => ({
  cube: "orders",
  name,
  title: name,
  description: `Calculated as ${sql}.`,
  type: "number",
  sql,
  format: "number",
  better: "higher",
});

it("plans a metric over the open drafts it reads, theirs included, in its cube and a joined one", async () => {
  const who = authorIn(fake, "omar@acme.com", await reviewedRepo());
  const drafts = [
    BIG,
    { ...BIG, cube: "products", title: "Big products" },
    calculated("doubled", "{big_orders} * 2"),
  ];
  for (const draft of drafts) {
    expect(await runCommand("metric.draft", draft, who)).toMatchObject({ ok: true });
  }

  const plan = await planMetric(
    who,
    calculated("mixed", "{doubled} / {products.big_products} / {count}"),
    planOptionsWithDrafts(who),
  );

  expect(plan.reliesOn).toEqual([
    { kind: "metric", name: "orders.big_orders" },
    { kind: "metric", name: "orders.doubled" },
    { kind: "metric", name: "products.big_products" },
  ]);
  expect(plan.reads).toEqual(["orders.doubled", "products.big_products", "orders.count"]);
  expect(plan.text).toContain("name: big_orders");
  expect(plan.beside?.map(({ file }) => file)).toEqual(["model/cubes/products.yml"]);
});

it("refuses drafts that read each other", async () => {
  const who = authorIn(fake, "omar@acme.com", await reviewedRepo());
  for (const draft of [BIG, calculated("doubled", "{big_orders} * 2")]) {
    expect(await runCommand("metric.draft", draft, who)).toMatchObject({ ok: true });
  }
  const circular = { ...calculated("big_orders", "{doubled} / 2"), version: 1 };
  expect(await runCommand("metric.draft", circular, who)).toMatchObject({
    ok: false,
    error: { message: "Drafts form a cycle through orders.big_orders." },
  });
});
