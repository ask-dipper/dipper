import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const drafts = [
  { command: "metric.draft", input: { ...BIG, filter: undefined, type: "max" } },
  { command: "segment.draft", input: { title: "Example segment", description: BIG.description } },
];
const peers = `cubes:
  - name: unflagged_refunds
    sql_table: lake.marts.fct_refunds
  - name: public_orders
    sql_table: lake.marts.fct_orders
`;

async function developer() {
  const repoDir = await repoWithMarts();
  await writeFile(join(repoDir, "model", "cubes", "peers.yml"), peers);
  return authorIn(fake, "omar@acme.com", repoDir);
}

it.each(drafts)(
  "$command refuses personal data declared only by dbt",
  async ({ command, input }) => {
    const context = await developer();
    const sql = command === "metric.draft" ? "customer_email" : "customer_email IS NOT NULL";
    await expect(
      runCommand(command, { ...input, cube: "unflagged_refunds", sql }, context),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  },
);

it.each(drafts)(
  "$command preserves the narrower audience of a peer cube's column",
  async ({ command, input }) => {
    const context = await developer();
    const sql = command === "metric.draft" ? "cost" : "cost > 50";
    await expect(
      runCommand(command, { ...input, cube: "public_orders", sql }, context),
    ).resolves.toMatchObject({ ok: true, result: { visibleTo: ["finance"] } });
  },
);
