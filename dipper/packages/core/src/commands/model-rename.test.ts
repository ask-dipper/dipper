// Renaming a cube or one of its members (concept/metrics.md#renaming-one), over a made-up client
// repo and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "bun:test";
import { resultOf } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryHomeDesks } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, repoWithModel, resetCube } from "../test/metric-repo.ts";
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

it("moves a metric the cube inherits on people's Home", async () => {
  const kid = `cubes:
  - name: kid
    extends: orders
    measures:
      - name: extra
        type: count
`;
  const { who } = await omar({ "model/cubes/kid.yml": kid }, ["kid2.extra"]);
  const homeDesks = memoryHomeDesks();
  const layout = initialLayout([], ["kid.count", "kid.extra"]);
  await homeDesks.save("sam@acme.com", 0, { layout, pins: [], chosen: true });
  const rename = { kind: "cube", name: "kid", to: "kid2" };
  const renamed = await runCommand("model.rename", rename, { ...who, homeDesks });
  expect(resultOf(renamed)).toMatchObject({ also: ["one person's Home"] });
  expect((await homeDesks.metrics.get("sam@acme.com"))?.metrics).toEqual([
    "kid2.count",
    "kid2.extra",
  ]);
});

/** A view that shows every field of orders. */
const everyField = (path: string) => `views:
  - name: v
    cubes:
      - join_path: orders
        includes: "*"
${path}`;
const COST = { kind: "metric", name: "orders.cogs", to: "cost" };

it.each([
  ["its own name", "", "v.cogs"],
  ["a prefix", "        prefix: true\n", "v.orders_cogs"],
  ["a prefix with an alias", "        prefix: true\n        alias: o\n", "v.o_cogs"],
])(
  "refuses to rename a metric used through a view of every field, under %s",
  async (_how, path, field) => {
    const { who, read } = await omar(
      { "model/views/v.yml": everyField(path), "skills/margins/SKILL.md": `Use ${field}.` },
      ["orders.cost"],
    );
    const refused = await runCommand("model.rename", COST, who);
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(refused)).toContain(`${field}, which is used by the skill margins`);
    expect(await read("model/cubes/orders.yml")).toContain("name: cogs");
  },
);

it.each([
  ["nothing uses its field there", "", "Use orders.cogs."],
  ["the view leaves it out", "        excludes: [cogs]\n", "Use v.cogs."],
])("renames a metric in a view of every field when %s", async (_when, path, skill) => {
  const { who, read } = await omar(
    { "model/views/v.yml": everyField(path), "skills/margins/SKILL.md": skill },
    ["orders.cost"],
  );
  resultOf(await runCommand("model.rename", COST, who));
  expect(await read("model/cubes/orders.yml")).toContain("name: cost");
});

it("renames a cube in the views beside cubes, in its own file and others", async () => {
  const view = (cube: string) => everyField("").replace("join_path: orders", `join_path: ${cube}`);
  const own = `${ORDERS}${view("orders")}`;
  const other = view("orders").replace("name: v", "name: w");
  const { who, read } = await omar({ "model/cubes/orders.yml": own, "model/cubes/zz.yml": other }, [
    "purchases.count",
  ]);
  resultOf(await runCommand("model.rename", PURCHASES, who));
  const renamed = await read("model/cubes/orders.yml");
  expect(renamed).toContain("- name: purchases\n");
  expect(renamed).toContain("join_path: purchases\n");
  expect(await read("model/cubes/zz.yml")).toContain("join_path: purchases\n");
});
