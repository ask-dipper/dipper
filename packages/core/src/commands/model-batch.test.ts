// Publishing drafts that rely on each other in one commit, over a made-up client repo and a fake
// Cube.
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { storeOf } from "../drafts/store.ts";
import { METRIC_DRAFTS } from "../metrics/stored.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { resultOf } from "../test/result.ts";
import { logOf } from "./client-repo.ts";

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

async function drafted(): Promise<Context> {
  const who = authorIn(fake, "omar@acme.com", await repoWithModel());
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
  const before = await logOf(who.repoDir);
  fake.replies.push(cubeReply([]), cubeReply([]), () => {
    void storeOf(METRIC_DRAFTS.store(who)).update("orders.big_orders", 1, null);
    return cubeReply([]);
  });
  expect(await runCommand("draft.publish", { drafts: DRAFTS }, who)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await ordersIn(who.repoDir)).toBe(ORDERS);
  expect(await logOf(who.repoDir)).toEqual(before);
  expect(resultOf(await runCommand("draft.list", {}, who))).toMatchObject([
    { name: "orders.big_share" },
    { name: "orders.large" },
  ]);
});
