import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { contextFor, runCommand, startFakeCube } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { afterAll, beforeAll, expect, it, setDefaultTimeout } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { answerAfter, calls, questionsIn, runs } from "../test/fixtures.ts";
import { openChat } from "../test/fixture-hooks.ts";

// Each test opens a chat, drafts through it, and publishes, which takes about a second here and
// two to four times that in CI's release run, where every core runs tests with coverage on. That
// tipped one past the default 5 seconds, so these get room the wait can't use up.
setDefaultTimeout(20_000);

let cube: Awaited<ReturnType<typeof startFakeCube>>;
beforeAll(async () => {
  cube = await startFakeCube();
  cube.members.set(
    "everyone",
    edits.map(({ name }) => ({ name, kind: "measure" })),
  );
  for (const { name } of edits) {
    cube.replies.push({
      data: [{ [name]: "1" }],
      annotation: {
        measures: { [name]: { title: name, type: "number" } },
        dimensions: {},
        timeDimensions: {},
      },
    });
  }
});
afterAll(() => {
  cube.close();
});

const DEV = "dev@acme.com";

const edits = [
  { kind: "metric", name: "orders.big_orders", version: 1 },
  { kind: "metric", name: "orders.small_orders", version: 1 },
];
const big = {
  cube: "orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  type: "count",
  filter: "{CUBE}.order_value > 200",
  format: "number",
  better: "higher",
};
const small = {
  ...big,
  title: "Small orders",
  description: "Orders worth at most $200.",
  filter: "{CUBE}.order_value <= 200",
};

it("shows both metrics in one approval and publishes neither before Allow", async () => {
  const seen: Message[][] = [];
  const t = await openChat(cube.cube, DEV, [
    runs("metric.draft", big, "draft-big"),
    runs("metric.draft", small, "draft-small"),
    calls("publish_cube_drafts", { drafts: edits }, "batch"),
    answerAfter(seen),
  ]);
  await t.agent.send(DEV, t.id, { text: "Add both order metrics together." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const [asked] = questionsIn(t.events);
  const [question] = asked?.questions ?? [];
  expect(asked?.id).toBe("write-batch");
  expect(question?.question).toBe("Publish these 2 metrics?");
  expect(question?.options[0]?.description).toMatch(
    /Big orders[\s\S]*order_value > 200[\s\S]*Small orders[\s\S]*order_value <= 200/,
  );
  const file = join(t.repoDir, "model", "cubes", "orders.yml");
  const model = async () => readFile(file, "utf8");
  expect(await model()).not.toMatch(/big_orders|small_orders/);
  await t.agent.answer(DEV, t.id, "write-batch", [{ question: 0, picked: ["Allow"] }]);
  await t.agent.idle(DEV, t.id);
  const result = (seen.at(-1) ?? []).findLast(({ role }) => role === "user");
  // Both go in one draft.publish, which core commits once (commands/metric-deps.test.ts).
  expect(JSON.stringify(result)).toContain(String.raw`draft.publish with {\"drafts\":[`);
  expect(JSON.stringify(result)).not.toContain("2. draft.publish with");
  expect(JSON.stringify(result)).not.toContain("it failed");
  expect(question?.options[0]?.description).toContain(
    "Dipper publishes them together in one commit, or none of them if any can't run.",
  );
  expect(await model()).toContain("big_orders");
  expect(await model()).toContain("small_orders");
});

const dimension = {
  cube: "orders",
  name: "ordered_at",
  title: "Ordered at",
  type: "time",
  sql: "CAST(ordered_at AS TIMESTAMP)",
};

it("includes the dimension warning in a mixed batch and publishes none when declined", async () => {
  const t = await openChat(cube.cube, DEV, [
    runs("metric.draft", big, "draft-big"),
    runs("dimension.draft", dimension, "draft-date"),
    calls(
      "publish_cube_drafts",
      {
        drafts: [
          { kind: "metric", name: "orders.big_orders", version: 1 },
          { kind: "dimension", name: "orders.ordered_at", version: 1 },
        ],
      },
      "mixed",
    ),
  ]);
  await t.agent.send(DEV, t.id, { text: "Add big orders and fix the order date together." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const [approval] = questionsIn(t.events);
  expect(approval?.questions[0]?.question).toBe("Publish these 2 cube edits?");
  expect(approval?.questions[0]?.options[0]?.description).toContain(
    "publishing moves which day every metric of orders counts a row on",
  );
  await t.agent.answer(DEV, t.id, "write-mixed", [{ question: 0, picked: ["Don't allow"] }]);
  await t.agent.idle(DEV, t.id);
  const model = await readFile(join(t.repoDir, "model", "cubes", "orders.yml"), "utf8");
  expect(model).not.toContain("big_orders");
  expect(model).not.toContain(dimension.sql);
});

it("does not ask to publish a batch containing a draft that has changed", async () => {
  const t = await openChat(cube.cube, DEV, [
    runs("metric.draft", big, "draft-big"),
    runs("metric.draft", small, "draft-small"),
    runs("metric.draft", { ...small, filter: "{CUBE}.order_value <= 100" }, "redraft"),
    calls("publish_cube_drafts", { drafts: edits }, "stale"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Publish both reviewed order metrics." });
  await t.agent.idle(DEV, t.id);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({
      type: "tool_end",
      callId: "stale",
      ok: false,
    }),
  );
  expect(questionsIn(t.events)).toHaveLength(0);
});

it("asks once about 13 reviewed drafts", async () => {
  const many = Array.from({ length: 13 }, (_each, index) => ({
    cube: "orders",
    title: `Order count ${String(index + 1)}`,
    description: "Counts orders.",
    type: "count",
    format: "number",
    better: "higher",
  }));
  const drafts = many.map(({ title }) => ({
    kind: "metric",
    name: `orders.${title.toLowerCase().replaceAll(" ", "_")}`,
    version: 1,
  }));
  const t = await openChat(cube.cube, DEV, [
    runs("draft.get", { kind: "metric", name: "orders.order_count_1" }, "first-draft"),
    calls("publish_cube_drafts", { drafts }, "many"),
  ]);
  const context = await contextFor(
    { repoDir: t.repoDir, dataDir: t.dataDir, cube: { apiUrl: cube.cube.apiUrl, secret: "test" } },
    DEV,
    { name: "cli" },
  );
  const prepared = await Promise.all(
    many.map(async (metric) => runCommand("metric.draft", metric, context)),
  );
  expect(prepared.every(({ ok }) => ok)).toBe(true);
  await t.agent.send(DEV, t.id, { text: "Publish all thirteen reviewed metrics." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(questionsIn(t.events)[0]?.questions[0]?.question).toBe("Publish these 13 metrics?");
});
