import { readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { logOf } from "./client-repo.ts";
import {
  authorIn,
  draftsOf,
  ORDERS,
  ordersIn,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);
const as = (email: string, repoDir: string) => authorIn(fake, email, repoDir);

const GROSS_UNITS = {
  cube: "orders",
  name: "gross_units",
  title: "Gross units",
  description: "Total units ordered.",
  type: "sum" as const,
  sql: "quantity",
  format: "number" as const,
  better: "higher" as const,
};

const AVG_UNIT_PRICE = {
  cube: "orders",
  name: "units_per_order",
  title: "Units per order",
  description: "Gross units divided by orders.",
  type: "number" as const,
  sql: "{gross_units} / NULLIF({count}, 0)",
  format: "number" as const,
  better: "higher" as const,
};

describe("interdependent metric drafts (#170)", () => {
  it("drafts, previews, and publishes two dependent metrics together in one commit", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    const commitsBefore = (await logOf(repoDir)).length;

    // 1. Draft base metric
    const first = await runCommand("metric.draft", GROSS_UNITS, omar);
    expect(first).toMatchObject({ ok: true, result: { name: "orders.gross_units", version: 1 } });

    // 2. Draft dependent metric referencing the open draft
    const second = await runCommand("metric.draft", AVG_UNIT_PRICE, omar);
    expect(second).toMatchObject({
      ok: true,
      result: {
        name: "orders.units_per_order",
        version: 1,
        reliesOn: [{ kind: "metric", name: "orders.gross_units" }],
      },
    });

    // Nothing is live in the cube file yet
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);

    // 3. Preview the dependent metric: Cube draft overlay runs cleanly
    fake.members
      .get("everyone")
      ?.push(
        { name: "orders.gross_units", kind: "measure", shortTitle: "Gross units" },
        { name: "orders.units_per_order", kind: "measure", shortTitle: "Units per order" },
      );
    const previewReply = {
      annotation: {
        measures: {
          "orders.units_per_order": { title: "Units per order", type: "number" },
          "orders.gross_units": { title: "Gross units", type: "number" },
          "orders.count": { title: "Orders", type: "number" },
        },
        dimensions: {},
        timeDimensions: {},
      },
      data: [{ "orders.units_per_order": 2.5, "orders.gross_units": 100, "orders.count": 40 }],
    };
    fake.replies.push(previewReply);

    const preview = await runCommand(
      "draft.preview",
      { kind: "metric", name: "orders.units_per_order" },
      omar,
    );
    expect(preview).toMatchObject({
      ok: true,
      result: {
        name: "orders.units_per_order",
        version: 1,
        comparedWith: ["orders.gross_units", "orders.count"],
      },
    });

    // 4. Publishing the dependent metric alone is refused
    const solo = await runCommand(
      "draft.publish",
      { kind: "metric", name: "orders.units_per_order", version: 1 },
      omar,
    );
    expect(solo).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(solo)).toContain("orders.gross_units");

    // 5. Batch publish missing the dependency is also refused
    const incomplete = await runCommand(
      "draft.publish",
      { drafts: [{ kind: "metric", name: "orders.units_per_order", version: 1 }] },
      omar,
    );
    expect(incomplete).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(incomplete)).toContain("orders.gross_units");

    // Still nothing live
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);

    // 6. Batch publish both together (even given in reverse dependency order) lands in one commit
    fake.replies.push(previewReply, previewReply);
    const published = await runCommand(
      "draft.publish",
      {
        drafts: [
          { kind: "metric", name: "orders.units_per_order", version: 1 },
          { kind: "metric", name: "orders.gross_units", version: 1 },
        ],
      },
      omar,
    );
    expect(published).toMatchObject({
      ok: true,
      result: {
        published: [
          { name: "orders.gross_units", changes: false },
          { name: "orders.units_per_order", changes: false },
        ],
      },
    });

    const after = await ordersIn(repoDir);
    expect(after).toContain("name: gross_units");
    expect(after).toContain("name: units_per_order");
    expect((await logOf(repoDir)).length).toBe(commitsBefore + 1);
    await expect(readdir(draftsOf(repoDir))).resolves.toEqual([]);
  });
});
