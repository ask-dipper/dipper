// Runs draft.publish of a metric against the real Cube in the local stack (compose.yaml), which reads Acme's
// disposable test repo, compiles its model again when a file there changes, and runs
// a new metric from a draft before the model holds it.
// `pnpm test:stack` starts the stack first. Each test puts the cube file back and commits that.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { commitFile, git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";

const FILE = "model/cubes/orders.yml";

const config = readTestStack();
const REPO = config.repoDir;

const BIG = {
  cube: "orders",
  name: "stack_test_big_orders",
  title: "Stack test big orders",
  description: "Orders worth over $200, for the stack test.",
  type: "count",
  filter: "{CUBE}.net_revenue_amount > 200",
  format: "number",
  better: "higher",
};

async function run(email: string, command: string, input: unknown) {
  return runCommand(command, input, await contextFor(config, email, { name: "cli" }));
}

const METRIC = { metric: "orders.stack_test_big_orders" };
const SEGMENT = { segment: "orders.stack_test_big" };
const METRIC_DRAFT = { kind: "metric", name: METRIC.metric };
const SEGMENT_DRAFT = { kind: "segment", name: SEGMENT.segment };

/** Saves the metric's draft, which the commands below preview and publish by name. */
async function draft(definition: unknown) {
  const drafted = await run("dev@acme.com", "metric.draft", definition);
  expect(drafted.ok).toBe(true);
}

const fileNow = async () => readFile(join(REPO, FILE), "utf8");
const lastCommit = async () => (await git(REPO, ["log", "-1", "--format=%s"])).trim();

let before: string | undefined;

afterEach(async () => {
  if (before !== undefined && (await fileNow()) !== before) {
    await writeFile(join(REPO, FILE), before);
    await commitFile(REPO, FILE, { author: "setup@acme.com", message: "Undo the stack test" });
  }
  before = undefined;
  // A draft a test left, such as one Cube couldn't run. One that was published is gone already.
  await run("dev@acme.com", "draft.discard", { kind: "metric", name: METRIC.metric });
  await run("dev@acme.com", "draft.discard", { kind: "segment", name: SEGMENT.segment });
});

describe("draft.publish of a metric against Cube", () => {
  it("adds a metric that Cube then answers for", async () => {
    before = await fileNow();
    await draft(BIG);
    await expect(run("dev@acme.com", "draft.publish", METRIC_DRAFT)).resolves.toMatchObject({
      ok: true,
      result: { name: "orders.stack_test_big_orders", visibleTo: ["everyone"] },
    });
    await expect(lastCommit()).resolves.toBe('Add metric "Stack test big orders"');
    const asked = { measures: ["orders.stack_test_big_orders", "orders.count"] };
    const answer = await run("sam@acme.com", "query.run", asked);
    const rows = JSON.stringify(answer.ok ? answer.result : answer.error);
    expect(rows).toMatch(/"orders\.stack_test_big_orders":\d+/);
  });

  it("changes a metric nothing uses, then removes it, and Cube follows each time", async () => {
    before = await fileNow();
    await draft(BIG);
    expect((await run("dev@acme.com", "draft.publish", METRIC_DRAFT)).ok).toBe(true);
    const { filter: _none, ...unfiltered } = BIG;
    await draft({
      ...unfiltered,
      type: "sum",
      sql: "{CUBE}.net_revenue_amount",
      format: "currency",
    });
    await expect(run("dev@acme.com", "draft.publish", METRIC_DRAFT)).resolves.toMatchObject({
      ok: true,
      result: { changes: true },
    });
    await expect(lastCommit()).resolves.toBe('Change metric "Stack test big orders"');
    const asked = { measures: ["orders.stack_test_big_orders"] };
    const answer = await run("sam@acme.com", "query.run", asked);
    expect(JSON.stringify(answer.ok ? answer.result : answer.error)).toMatch(
      /"orders\.stack_test_big_orders":\d+(?:\.\d+)?[,}]/,
    );
    await expect(run("dev@acme.com", "metric.remove", METRIC)).resolves.toMatchObject({
      ok: true,
      result: { title: "Stack test big orders" },
    });
    await expect(lastCommit()).resolves.toBe('Remove metric "Stack test big orders"');
    await expect(fileNow()).resolves.toBe(before);
    expect((await run("sam@acme.com", "query.run", asked)).ok).toBe(false);
    // Three changes to the model, each of which Cube runs and then loads.
  }, 30_000);

  it("saves nothing when Cube can't run the metric, and Cube keeps answering", async () => {
    before = await fileNow();
    const commit = await lastCommit();
    const { filter: _none, ...unfiltered } = BIG;
    await draft({ ...unfiltered, type: "sum", sql: "no_such_column" });
    const published = await run("dev@acme.com", "draft.publish", METRIC_DRAFT);
    expect(published.ok ? "" : published.error.message).toContain(
      "Cube couldn't run orders.stack_test_big_orders, so nothing was published.",
    );
    await expect(fileNow()).resolves.toBe(before);
    await expect(lastCommit()).resolves.toBe(commit);
    const answer = await run("sam@acme.com", "query.run", { measures: ["orders.count"] });
    expect(answer.ok).toBe(true);
  });
});

describe("draft.preview of a metric against Cube", () => {
  it("runs a metric nobody has published, and leaves the model as it was", async () => {
    before = await fileNow();
    const commit = await lastCommit();
    await draft(BIG);
    const preview = await run("dev@acme.com", "draft.preview", METRIC_DRAFT);
    const text = JSON.stringify(preview.ok ? preview.result : preview.error);
    expect(text).toContain('"comparedWith":["orders.count"]');
    // One row for the last 30 completed days, and one for each of the last 12 completed months.
    expect(text).toMatch(/"orders\.stack_test_big_orders":\d+,"orders\.count":\d+/);
    expect(text.match(/"orders\.ordered_at\.month":/g)).toHaveLength(12);
    await expect(fileNow()).resolves.toBe(before);
    await expect(lastCommit()).resolves.toBe(commit);
    const live = await run("sam@acme.com", "query.run", {
      measures: ["orders.stack_test_big_orders"],
    });
    expect(live.ok).toBe(false);
  });
});

describe("a segment against Cube", () => {
  const BIG_SEGMENT = {
    cube: "orders",
    name: "stack_test_big",
    title: "Stack test big",
    description: "Orders worth over $200, for the stack test.",
    sql: "{CUBE}.net_revenue_amount > 200",
  };

  it("previews a segment nobody has published, then adds one that Cube filters by", async () => {
    before = await fileNow();
    const drafted = await run("dev@acme.com", "segment.draft", BIG_SEGMENT);
    expect(drafted.ok).toBe(true);
    const preview = await run("dev@acme.com", "draft.preview", SEGMENT_DRAFT);
    const shown = JSON.stringify(preview.ok ? preview.result : preview.error);
    // Some of the last 30 days' orders are big, and not all of them.
    expect(shown).toMatch(/"share":0\.\d+/);
    await expect(fileNow()).resolves.toBe(before);
    const published = await run("dev@acme.com", "draft.publish", SEGMENT_DRAFT);
    expect(published.ok).toBe(true);
    await expect(lastCommit()).resolves.toBe('Add segment "Stack test big"');
    const asked = { measures: ["orders.count"], segments: ["orders.stack_test_big"] };
    const answer = await run("sam@acme.com", "query.run", asked);
    expect(JSON.stringify(answer.ok ? answer.result : answer.error)).toMatch(/"orders\.count":\d+/);
  });

  it("saves nothing when Cube can't run the segment", async () => {
    before = await fileNow();
    const commit = await lastCommit();
    await run("dev@acme.com", "segment.draft", { ...BIG_SEGMENT, sql: "no_such_column > 1" });
    const published = await run("dev@acme.com", "draft.publish", SEGMENT_DRAFT);
    expect(published.ok ? "" : published.error.message).toContain(
      "Cube couldn't run orders.stack_test_big, so nothing was published.",
    );
    await expect(fileNow()).resolves.toBe(before);
    await expect(lastCommit()).resolves.toBe(commit);
  });
});
