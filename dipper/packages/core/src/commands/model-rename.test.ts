// Renaming a cube or one of its members (concept/metrics.md#renaming-one), over a made-up client
// repo and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "bun:test";
import { resultOf } from "../command.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { commitAll } from "./client-repo.ts";

const fake = fakeCube(resetCube);

/** Omar, a developer, in a new repo with these files beside its own, and Cube, which runs these. */
async function omar(files: Readonly<Record<string, string>>, runs: readonly string[]) {
  const repoDir = await repoWithModel();
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await commitAll(repoDir, "Add files");
  fake.draftMembers.set(
    "everyone",
    runs.map((name) => ({ name, kind: "measure" })),
  );
  fake.replies.push(cubeReply([]));
  const read = async (file: string) => readFile(join(repoDir, file), "utf8");
  return { who: authorIn(fake, "omar@acme.com", repoDir), read };
}

/** Purchases, once the orders cube is renamed to it. */
const PURCHASES = { kind: "cube", name: "orders", to: "purchases" };

it("renames the cube in the copy_of of another cube's metrics", async () => {
  const daily = (cube: string) => `cubes:
  - name: daily
    sql_table: lake.marts.fct_daily
    measures:
      - name: orders
        type: count
        meta: { copy_of: ${cube}.count, unlisted: true }
      - name: more_orders
        type: count
        meta:
          copy_of: ${cube}.count # The same number.
      - name: products
        type: count
        meta: { copy_of: products.count }
`;
  const file = "model/cubes/daily.yml";
  const { who, read } = await omar({ [file]: daily("orders") }, ["purchases.count"]);
  const renamed = resultOf(await runCommand("model.rename", PURCHASES, who));
  expect(renamed).toMatchObject({ files: ["model/cubes/orders.yml", file, "apps/sales/app.yaml"] });
  expect(await read(file)).toBe(daily("purchases"));
});
