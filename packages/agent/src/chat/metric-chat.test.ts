// Adding a metric or a segment from the chat (concept/metrics.md#adding-a-metric): the agent saves a draft
// unasked, and Dipper asks the person, in its own words, before the draft is published.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { questionsIn, runs } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";

const cube = sharedCube();

const DEV = "dev@acme.com";
const SAM = "sam@acme.com";

const BIG = {
  cube: "orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  type: "count",
  filter: "{CUBE}.order_value > 200",
  format: "number",
  better: "higher",
};

const run = runs;
const questions = questionsIn;
const started = async (email: string, responses: FauxResponseStep[]) =>
  openChat(cube, email, responses);

it("drafts unasked, refuses a publish that names no version, and asks before one that does", async () => {
  const metric = "orders.big_orders";
  const t = await started(DEV, [
    run("metric.draft", BIG, "call-1"),
    run("draft.publish", { kind: "metric", name: metric }, "call-2"),
    run("draft.publish", { kind: "metric", name: metric, version: 1 }, "call-3"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Add a metric for orders over $200 and publish it." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questions(t.events)).toHaveLength(1);
  });
  expect(questions(t.events)).toEqual<unknown>([
    expect.objectContaining({
      id: "write-call-3",
      kind: "write",
      questions: [
        {
          header: "Permission",
          question: "Publish the metric orders.big_orders?",
          options: [
            {
              label: "Allow",
              description:
                'Adds the metric "Big orders" to orders, for everyone to query. Orders worth over $200. Calculated as a count of rows, where {CUBE}.order_value > 200. Takes effect straight away.',
            },
            { label: "Don't allow", description: "Don't run it." },
          ],
        },
      ],
    }),
  ]);
  // Nothing is in the model until the person allows it.
  const orders = await readFile(join(t.repoDir, "model", "cubes", "orders.yml"), "utf8");
  expect(orders).not.toContain("big_orders");
});

it("asks before a segment is published, saying which rows it keeps", async () => {
  const segment = "orders.big_orders";
  const draft = {
    cube: "orders",
    title: "Big orders",
    description: "Orders worth over $200.",
    sql: "{CUBE}.order_value > 200",
  };
  const t = await started(DEV, [
    run("segment.draft", draft, "call-1"),
    run("draft.publish", { kind: "segment", name: segment }, "call-2"),
    run("draft.publish", { kind: "segment", name: segment, version: 1 }, "call-3"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Save orders over $200 as a segment and publish it." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questions(t.events)).toHaveLength(1);
  });
  expect(questions(t.events)).toEqual<unknown>([
    expect.objectContaining({
      id: "write-call-3",
      questions: [
        expect.objectContaining({
          question: "Publish the segment orders.big_orders?",
          options: [
            {
              label: "Allow",
              description:
                'Adds the segment "Big orders" to orders, for everyone to query. Orders worth over $200. Keeps the rows where {CUBE}.order_value > 200. Takes effect straight away.',
            },
            { label: "Don't allow", description: "Don't run it." },
          ],
        }),
      ],
    }),
  ]);
  const orders = await readFile(join(t.repoDir, "model", "cubes", "orders.yml"), "utf8");
  expect(orders).not.toContain("big_orders");
});

it("retitles a metric with a draft under its own name, and asks before publishing it", async () => {
  const metric = "orders.count";
  const retitled = {
    cube: "orders",
    name: "count",
    title: "Placed orders",
    description: "Orders placed, less those cancelled since.",
    type: "count",
    filter: "NOT {CUBE}.is_cancelled",
    format: "number",
    better: "higher",
  };
  const t = await started(DEV, [
    run("metric.draft", retitled, "call-1"),
    run("draft.publish", { kind: "metric", name: metric, version: 1 }, "call-2"),
  ]);
  await t.agent.send(DEV, t.id, { text: 'Call the Orders metric "Placed orders" instead.' });
  await t.agent.idle(DEV, t.id);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: true }),
  );
  await eventually(() => {
    expect(questions(t.events)).toHaveLength(1);
  });
  expect(questions(t.events)).toEqual<unknown>([
    expect.objectContaining({
      id: "write-call-2",
      questions: [expect.objectContaining({ question: "Publish the metric orders.count?" })],
    }),
  ]);
});

it("doesn't let someone who can't add metrics draft one", async () => {
  const t = await started(SAM, [run("metric.draft", BIG, "call-1")]);
  await t.agent.send(SAM, t.id, { text: "Add a metric for orders over $200." });
  await t.agent.idle(SAM, t.id);
  expect(questions(t.events)).toEqual([]);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "call-1", ok: false }),
  );
});
