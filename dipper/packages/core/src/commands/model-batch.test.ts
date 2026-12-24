// Publishing drafts that rely on each other in one commit, over a made-up client repo and a fake
// Cube.
import { expect, it } from "bun:test";
import { resultOf, type Context } from "../command.ts";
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
import { logOf } from "./client-repo.ts";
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

const COGS: MetricDraft = {
  cube: "orders",
  name: "cogs",
  title: "Cost of goods",
  description: "What the goods cost.",
  type: "sum",
  sql: "cost",
  format: "currency",
  better: "lower",
};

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

it("says when a change shows a metric to a group that doesn't see it now", async () => {
  const repoDir = await repoWithModel();
  await reviewed(repoDir, "orders", [
    { name: "cost", pii: false },
    { name: "weight", pii: false },
  ]);
  const who = authorIn(fake, "omar@acme.com", repoDir);
  // Only finance sees orders.cogs, and everyone sees orders.count.
  const widens = async (draft: Partial<MetricDraft>): Promise<boolean> =>
    (await planMetric(who, { ...COGS, ...draft })).widens;
  expect(await widens({ groups: ["everyone"] })).toBe(true);
  expect(await widens({ groups: ["finance", "marketing"] })).toBe(true);
  expect(await widens({ groups: ["finance"] })).toBe(false);
  expect(await widens({})).toBe(false);
  expect(
    await widens({ name: "count", title: "Weight", sql: "weight", groups: ["marketing"] }),
  ).toBe(false);
  // A new metric widens nothing.
  expect(
    await widens({ name: "weight", title: "Weight", sql: "weight", groups: ["everyone"] }),
  ).toBe(false);
});
