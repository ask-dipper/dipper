// A metric's stored draft: metric.draft, and draft.get, draft.list, and draft.discard of the
// metric kind, over made-up client repos and a fake Cube.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { metricDraftSummary } from "../metrics/summary.ts";
import { runCommand } from "../registry.ts";
import { supportContext } from "./client-repo.ts";
import {
  authorIn,
  BIG,
  cubeRuns as cubeRunsIn,
  ORDERS,
  ordersIn,
  publishDrafted,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

const as = (email: string, repoDir: string) => authorIn(fake, email, repoDir);
const cubeRuns = (name: string) => {
  cubeRunsIn(fake, name);
};

describe("a metric's stored draft", () => {
  it("is shared by everyone who may add metrics, and counts its changes", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("metric.draft", BIG, omar);
    const again = await runCommand("metric.draft", { ...BIG, description: "Over $200." }, omar);
    expect(again).toMatchObject({ ok: true, result: { version: 2 } });
    const support = { ...omar, person: supportContext(repoDir, fake.cube).person };
    await expect(
      runCommand("draft.get", { kind: "metric", name: "orders.big_orders" }, support),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        name: "orders.big_orders",
        definition: { ...BIG, description: "Over $200." },
        by: "omar@acme.com",
        at: "2026-11-18T14:00:00.000Z",
        version: 2,
      },
    });
    await expect(runCommand("draft.list", { kind: "metric" }, support)).resolves.toEqual({
      ok: true,
      result: [
        {
          kind: "metric",
          name: "orders.big_orders",
          title: "Big orders",
          by: "omar@acme.com",
          at: "2026-11-18T14:00:00.000Z",
          version: 2,
        },
      ],
    });
  });

  it("refuses a change, a publish, or a discard that names an older version", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("metric.draft", BIG, omar);
    await runCommand("metric.draft", { ...BIG, description: "Over $200." }, omar);
    const metric = "orders.big_orders";
    for (const [command, input] of [
      ["metric.draft", { ...BIG, version: 1 }],
      ["draft.publish", { kind: "metric", name: metric, version: 1 }],
      ["draft.discard", { kind: "metric", name: metric, version: 1 }],
    ] as const) {
      await expect(runCommand(command, input, omar)).resolves.toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
    }
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("saves nothing for a metric it refuses", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("metric.draft", { ...BIG, name: "email" }, omar);
    await expect(runCommand("draft.list", { kind: "metric" }, omar)).resolves.toEqual({
      ok: true,
      result: [],
    });
  });

  it("goes when it is discarded, and when it is published", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    const metric = "orders.big_orders";
    await runCommand("metric.draft", BIG, omar);
    await expect(
      runCommand("draft.discard", { kind: "metric", name: metric }, omar),
    ).resolves.toMatchObject({
      ok: true,
      result: { name: metric, version: 1 },
    });
    await expect(
      runCommand("draft.publish", { kind: "metric", name: metric }, omar),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    cubeRuns(metric);
    await publishDrafted(BIG, omar);
    await expect(runCommand("draft.list", { kind: "metric" }, omar)).resolves.toEqual({
      ok: true,
      result: [],
    });
  });

  it("stays when Cube can't run the metric", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await publishDrafted(BIG, omar);
    await expect(runCommand("draft.list", { kind: "metric" }, omar)).resolves.toMatchObject({
      ok: true,
      result: [{ name: "orders.big_orders" }],
    });
  });

  it("tells whoever is asked to allow the publish which term it removes", async () => {
    const repoDir = await repoWithModel();
    await writeFile(
      join(repoDir, "terms.yml"),
      "big_order:\n  title: Big order\n  description: An order over $200.\n",
    );
    const omar = as("omar@acme.com", repoDir);
    await runCommand("metric.draft", BIG, omar);
    await expect(metricDraftSummary(omar, "orders.big_orders", 1)).resolves.toBe(
      'Adds the metric "Big orders" to orders, for everyone to query. Orders worth over $200. Calculated as a count of rows, where {CUBE}.order_value > 200. Removes the term "Big order", which the metric replaces.',
    );
    // A draft that moved on has nothing to say goes live.
    await expect(metricDraftSummary(omar, "orders.big_orders", 2)).resolves.toBeUndefined();
  });

  it("says what a publish would do to the app, which asks with the chat's words", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("metric.draft", BIG, omar);
    const named = { kind: "metric", name: "orders.big_orders" };
    await expect(runCommand("draft.summary", { ...named, version: 1 }, omar)).resolves.toEqual({
      ok: true,
      result: {
        summary:
          'Adds the metric "Big orders" to orders, for everyone to query. Orders worth over $200. Calculated as a count of rows, where {CUBE}.order_value > 200.',
      },
    });
    await expect(runCommand("draft.summary", { ...named, version: 2 }, omar)).resolves.toEqual({
      ok: true,
      result: { summary: null },
    });
  });

  it("is listed beside every other kind of draft, and refuses a name its kind never keeps", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("metric.draft", BIG, omar);
    const segment = { cube: "orders", title: "Big orders", sql: "{CUBE}.order_value > 200" };
    await runCommand("segment.draft", { ...segment, description: "Orders over $200." }, omar);
    const listed = await runCommand("draft.list", {}, omar);
    expect(listed.ok ? listed.result : listed.error).toMatchObject([
      { kind: "metric", name: "orders.big_orders" },
      { kind: "segment", name: "orders.big_orders" },
    ]);
    await expect(
      runCommand("draft.get", { kind: "metric", name: "big orders" }, omar),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("is for developers and the support account", async () => {
    const repoDir = await repoWithModel();
    const maya = as("li@acme.com", repoDir);
    for (const command of ["draft.get", "draft.list", "draft.discard", "draft.summary"]) {
      const input = {
        kind: "metric",
        ...(command === "draft.list" ? {} : { name: "orders.big_orders" }),
        ...(command === "draft.summary" ? { version: 1 } : {}),
      };
      const refused = await runCommand(command, input, maya);
      expect(refused.ok ? "" : refused.error.code).toBe("forbidden");
    }
  });
});
