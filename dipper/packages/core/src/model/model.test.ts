import { expect, test } from "bun:test";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { allMembersOf, cubesByName, cubesIn, findCube, readModel } from "./model.ts";
import { buildModelReach, readModelReach, readModelWithReach } from "./view-reach.ts";

const ORDERS = "model/cubes/orders.yml";
const cube = (name: string, rest = ""): string =>
  `cubes:\n  - name: ${name}\n    sql_table: lake.marts.fct_${name}\n${rest}`;
const JOINED = cube(
  "orders",
  `    joins: [{ name: products, relationship: many_to_one }]
    measures: [{ name: count, type: count }]
`,
);
const PRODUCTS = cube("products", "    dimensions: [{ name: category, type: string }]\n");
const VIEW = `views:
  - name: shop
    cubes:
      - { join_path: orders, includes: [count] }
      - { join_path: orders.products, includes: [category] }
`;

test("inherits members from the same model, with the nearest definition first", () => {
  const model = cubesIn(
    ORDERS,
    `cubes:
  - name: root
    dimensions: [{ name: day, type: time }, { name: region, type: string }]
  - name: parent
    extends: root
    measures: [{ name: count, type: count }]
  - name: child
    extends: parent
    dimensions: [{ name: day, type: string }]
  - { name: broken, extends: missing }
  - { name: a, extends: b }
  - { name: b, extends: a }
`,
  );
  const byName = cubesByName(model);
  const inherited = (name: string) => allMembersOf(byName, findCube(model, name).cube);
  expect(inherited("child")).toEqual([
    { name: "day", type: "string" },
    { name: "count", type: "count" },
    { name: "region", type: "string" },
  ]);
  expect(inherited("broken")).toBeUndefined();
  expect(inherited("a")).toBeUndefined();
});

async function write(repoDir: string, file: string, text: string): Promise<void> {
  await mkdir(dirname(join(repoDir, file)), { recursive: true });
  await writeFile(join(repoDir, file), text);
}

async function repoWithView(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-model-"));
  await write(repoDir, ORDERS, JOINED);
  await write(repoDir, "model/cubes/products.yml", PRODUCTS);
  await write(repoDir, "model/views/shop.yml", VIEW);
  return repoDir;
}

test("indirect reach follows the join direction, including around cycles", () => {
  const joins = (name: string) => [{ name, relationship: "many_to_one" }];
  const model = buildModelReach(
    [
      { name: "sales", joins: joins("products") },
      { name: "products", joins: joins("brands") },
      { name: "brands", joins: joins("products") },
      { name: "spend", joins: joins("brands") },
    ],
    [],
  );
  expect(model.canReach("sales", "spend")).toBe(false);
  expect(model.canReach("sales", "brands")).toBe(true);
  expect(model.canReach("brands", "sales")).toBe(false);
  expect(model.sharedDimensionCubes(["sales", "spend"])).toEqual(["products", "brands"]);
});

test("the model's reach is worked out again only after a cube or view changes", async () => {
  const repoDir = await repoWithView();
  const { model, reach } = await readModelWithReach(repoDir);
  expect(model).toEqual(await readModel(repoDir));
  expect(model[0]?.cube).toBe(reach.cubes.get("orders"));
  expect(Object.isFrozen(model)).toBe(true);
  expect(Object.isFrozen(model[0])).toBe(true);
  expect(reach.views.get("shop")?.canSplit("count", "category")).toBe(true);
  expect(await readModelReach(repoDir)).toBe(reach);

  // A draft neither takes the live reach nor replaces it.
  const { model: edited, reach: drafted } = await readModelWithReach(
    repoDir,
    new Map([[ORDERS, cube("orders")]]),
  );
  expect(edited[0]?.cube).toBe(drafted.cubes.get("orders"));
  expect(edited[0]?.cube).not.toBe(model[0]?.cube);
  expect((await readModelWithReach(repoDir)).model).toBe(model);
  expect(drafted.canReach("orders", "products")).toBe(false);
  expect(await readModelReach(repoDir, new Map())).not.toBe(reach);
  expect(await readModelReach(repoDir)).toBe(reach);

  await write(repoDir, "model/views/shop.yml", VIEW.replace("name: shop", "name: store"));
  const renamed = await readModelReach(repoDir);
  expect([...renamed.views.keys()]).toEqual(["store"]);
  await write(repoDir, ORDERS, JOINED.replace("many_to_one", "one_to_many"));
  const turned = await readModelReach(repoDir);
  expect(turned.canReach("orders", "products")).toBe(false);
  expect(turned.canReach("products", "orders")).toBe(true);
});

test("a bad cube file leaves the views with no cubes only while it is bad", async () => {
  const repoDir = await repoWithView();
  await write(repoDir, ORDERS, "cubes: {");
  const { model, reach: broken } = await readModelWithReach(repoDir);
  expect(model).toEqual([]);
  expect([broken.cubes.size, [...broken.views.keys()]]).toEqual([0, ["shop"]]);
  expect(await readModelReach(repoDir)).not.toBe(broken);
  await write(repoDir, ORDERS, JOINED);
  expect([...(await readModelReach(repoDir)).cubes.keys()]).toEqual(["orders", "products"]);
});
