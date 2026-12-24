// Removing a cube or a join (concept/metrics.md#removing-a-cube), over a made-up client repo and a
// fake Cube.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { resultOf } from "../command.ts";
import { runCommand } from "../registry.ts";
import { commitAll } from "./client-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

/** A cube whose first metric nobody can query, joined to products. */
const HELPED = `cubes:
  - name: helped
    sql_table: lake.marts.fct_helped
    joins:
      - name: products
        sql: "{CUBE}.variant_id = {products.variant_id}"
        relationship: many_to_one
    measures:
      - name: helper
        type: count
        public: false
      - name: total
        sql: amount
        type: sum
`;

/** The same cube, which nobody can query at all. */
const HIDDEN = HELPED.replace("    sql_table:", "    public: false\n    sql_table:");

/** Omar, a developer, in a new repo with these cube files beside its own. */
async function omar(files: Readonly<Record<string, string>>) {
  const repoDir = await repoWithModel();
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(repoDir, "model/cubes", name), text);
  }
  await commitAll(repoDir, "Add cubes");
  fake.draftMembers.set("everyone", [
    { name: "helped.total", kind: "measure" },
    { name: "orders.count", kind: "measure" },
  ]);
  fake.replies.push(cubeReply([]));
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

describe("the metric Cube runs before a removal", () => {
  it("isn't a hidden one of the cube that loses a join", async () => {
    const { who } = await omar({ "helped.yml": HELPED });
    resultOf(await runCommand("cube.join.remove", { cube: "helped", to: "products" }, who));
    expect(fake.queries).toMatchObject([{ measures: ["helped.total"] }]);
  });

  it("is another cube's when the cube that loses a join is hidden", async () => {
    const { who } = await omar({ "helped.yml": HIDDEN });
    resultOf(await runCommand("cube.join.remove", { cube: "helped", to: "products" }, who));
    expect(fake.queries).toMatchObject([{ measures: ["orders.count"] }]);
  });

  it("isn't a hidden one of another cube", async () => {
    const { who } = await omar({ "a_helped.yml": HELPED });
    resultOf(await runCommand("cube.remove", { cube: "visits" }, who));
    expect(fake.queries).toMatchObject([{ measures: ["helped.total"] }]);
  });

  it("isn't one of a hidden cube", async () => {
    const { who } = await omar({ "a_helped.yml": HIDDEN });
    resultOf(await runCommand("cube.remove", { cube: "visits" }, who));
    expect(fake.queries).toMatchObject([{ measures: ["orders.count"] }]);
  });
});

it("keeps a view written in the file of the cube it removes", async () => {
  const view = `views:
  # Orders, for everyone.
  - name: overview
    cubes:
      - join_path: orders
        includes: [count]
`;
  const file = "model/cubes/stock.yml";
  const { repoDir, who } = await omar({
    "stock.yml": `# Stock.\ncubes:\n  - name: stock\n    sql_table: lake.marts.fct_stock\n\n${view}`,
  });
  resultOf(await runCommand("cube.remove", { cube: "stock" }, who));
  expect(await readFile(join(repoDir, file), "utf8")).toBe(`# Stock.\n\n${view}`);
  fake.replies.push(cubeReply([]));
  resultOf(await runCommand("cube.remove", { cube: "visits" }, who));
  expect(existsSync(join(repoDir, "model/cubes/visits.yml"))).toBe(false);
});
