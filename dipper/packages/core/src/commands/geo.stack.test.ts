// Overlay a small, reviewed warehouse cube on Acme in a private draft. No new
// table, client model file or access to actual shipping addresses is needed.
import { expect, it } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { geoCubeText } from "../geo/geo-file.ts";
import { planJoinIn } from "../cubes/join-plan.ts";
import { cubesIn, readModel } from "../model/model.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { repoWithModel } from "../test/metric-repo.ts";
import { resultOf } from "../calls/command.ts";

const stores = memoryStores(() => undefined, { testAudit: true });

// Run each warehouse preview in its own draft with a fresh, count-free source.

it("checks both geographic levels against the warehouse before installing them", async () => {
  const context = await contextFor(
    readTestStack(),
    "dev@acme.com",
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  const repoDir = await repoWithModel();
  await writeFile(
    join(repoDir, "model/cubes/geo_sales.yml"),
    `cubes:
  - name: geo_sales
    sql: SELECT * FROM (VALUES (1,'AL','01001'),(2,'DC','11001')) sales(id,abbreviation,fips)
    meta:
      source_columns: [{ name: abbreviation, pii: false }, { name: fips, pii: false }]
    measures:
      - name: count
        type: count
    dimensions:
      - name: id
        sql: id
        type: number
        primary_key: true
        public: false
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`,
  );
  for (const [to, column, key, rows] of [
    ["geo_states", "abbreviation", "state_code", 51],
    ["geo_counties", "fips", "county_code", 3144],
  ] as const) {
    const result = resultOf(
      await runCommand(
        "cube.join.preview",
        { cube: "geo_sales", to, column, to_column: key },
        { ...context, repoDir },
      ),
    );
    expect(result).toMatchObject({ key: { rows, values: rows } });
  }
});

const coordinates = {
  cube: "destinations",
  us_location: { latitude: "shipping_latitude", longitude: "shipping_longitude" },
};
const levels = ["geo_counties", "geo_states"] as const;
type CoordinateLevel = (typeof levels)[number];
const destinationFile = "model/cubes/destinations.yml";

// The planner seeds a fresh repo with any joins this case starts with. Only
// the commands under test need to compile drafts against the running Cube.
async function destinations(installed: readonly CoordinateLevel[] = []) {
  const context = await contextFor(
    readTestStack(),
    "dev@acme.com",
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  const repoDir = await repoWithModel();
  const columns = ["shipping_latitude", "shipping_longitude"].map((name) => ({
    name,
    type: "DOUBLE",
    pii: true,
  }));
  const warehouse = { table: "lake.marts.destinations", columns, lookups: [] };
  await writeFile(
    join(repoDir, destinationFile),
    `cubes:
  - name: destinations
    sql: |-
      SELECT * FROM (VALUES (1,40.7484,-73.9857),(2,39.0,-102.04635),(3,NULL,NULL),(4,95.0,-100.0))
        f(id,shipping_latitude,shipping_longitude)
    meta: ${JSON.stringify({ mart: "destinations", warehouse })}
    dimensions:
      - name: id
        type: number
        sql: id
        primary_key: true
        public: false
    measures:
      - name: count
        type: count
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`,
  );
  const model = async () => readFile(join(repoDir, destinationFile), "utf8");
  const original = await model();
  for (const to of installed) {
    await writeFile(join(repoDir, `model/cubes/${to}.yml`), geoCubeText(to));
    const plan = planJoinIn(
      context.cube.warehouse,
      { model: await readModel(repoDir), marts: [] },
      { ...coordinates, to },
    );
    await writeFile(join(repoDir, plan.file), plan.text);
  }
  return { context: { ...context, repoDir }, model, original };
}

it("keeps the shared lookup until the last coordinate join is removed, then restores the SQL", async () => {
  const { context, model, original } = await destinations(levels);
  const sql = (text: string) => cubesIn(destinationFile, text)[0]?.cube.sql;
  for (const to of levels) {
    resultOf(await runCommand("cube.join.remove", { cube: coordinates.cube, to }, context));
    expect((await model()).includes("WITH dipper_spans AS")).toBe(to === "geo_counties");
  }
  expect(sql(original)).toContain("SELECT * FROM (VALUES (1,40.7484");
  expect(sql(await model())).toEqual(sql(original));
});
