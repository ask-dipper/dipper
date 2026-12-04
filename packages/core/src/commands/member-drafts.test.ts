import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { authorIn, ordersIn, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { clientRepo } from "./client-repo.ts";

const ORDERS = `# Keep the notes on this cube.
cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: count
        type: count
      - name: costs
        title: Original metric
        # Finance checks this against supplier invoices.
        description: What we paid suppliers.
        sql: cost
        type: sum
        meta: { better: lower }
    segments:
      - name: valued
        title: Original segment
        # Finance excludes orders with no value.
        description: Orders with a value.
        sql: order_value > 0
    dimensions:
      - name: ordered_at
        title: Original dimension
        # Use the instant the order was placed.
        sql: ordered_at
        type: time
    access_policy:
      - group: everyone
        member_level: { includes: "*", excludes: [costs, valued, ordered_at] }
      - group: finance
        member_level: { includes: "*" }
`;

const cases = [
  {
    noun: "metric",
    name: "costs",
    kind: "measure",
    body: {
      description: "What we paid suppliers.",
      sql: "cost",
      type: "sum",
      format: "number",
      better: "lower",
    },
  },
  {
    noun: "segment",
    name: "valued",
    kind: "segment",
    body: { description: "Orders with a value.", sql: "order_value > 0" },
  },
  {
    noun: "dimension",
    name: "ordered_at",
    kind: "dimension",
    body: { column: "ordered_at", type: "time" },
  },
] as const;

const fake = fakeCube(resetCube);

async function repoWithOrders(): Promise<string> {
  const repoDir = await clientRepo(false);
  const mart = join(repoDir, "transform/models");
  const model = join(repoDir, "model/cubes");
  await Promise.all([mkdir(mart, { recursive: true }), mkdir(model, { recursive: true })]);
  await Promise.all([
    writeFile(join(model, "orders.yml"), ORDERS),
    writeFile(
      join(mart, "marts.yml"),
      "models:\n  - name: fct_orders\n    columns: [{ name: ordered_at }]\n",
    ),
  ]);
  return repoDir;
}

/** Compare the policy's exclusions as a set, and every other part of the file as text. */
function sortExclusions(text: string): string {
  return text.replace(
    /excludes: \[([^\]]+)\]/,
    (_match, names: string) => `excludes: [${names.split(", ").toSorted().join(", ")}]`,
  );
}

it.each(cases)(
  "$noun draft keeps the audience and publishes the edit with comments intact",
  async ({ noun, name, kind, body }) => {
    const repoDir = await repoWithOrders();
    const context: Context = authorIn(fake, "omar@acme.com", repoDir);
    const full = `orders.${name}`;
    const title = `Revised ${noun}`;
    const drafted = await runCommand(
      `${noun}.draft`,
      { cube: "orders", name, title, ...body },
      context,
    );
    expect(drafted).toMatchObject({
      ok: true,
      result: { name: full, changes: true, visibleTo: ["finance"], version: 1 },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);

    fake.members.get("finance")?.push({ name: full, kind });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [],
    });
    await expect(
      runCommand("draft.publish", { kind: noun, name: full, version: 1 }, context),
    ).resolves.toMatchObject({ ok: true, result: { name: full, visibleTo: ["finance"] } });
    const expected = ORDERS.replace(`title: Original ${noun}`, `title: ${title}`);
    expect(sortExclusions(await ordersIn(repoDir))).toBe(sortExclusions(expected));
  },
);
