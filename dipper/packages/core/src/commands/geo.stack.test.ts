// Overlay a small, reviewed warehouse cube on Acme in a private draft. No new
// table, client model file or access to actual shipping addresses is needed.
import { expect, it } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { geoCubeText } from "../geo/geo-file.ts";
import { withoutAddedIds } from "../model/subject-ids.ts";
import { planJoinIn } from "../cubes/join-plan.ts";
import { cubesIn, readModel } from "../model/model.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { repoWithModel } from "../test/metric-repo.ts";
import { resultOf } from "../calls/command.ts";

const stores = memoryStores(() => undefined, { testAudit: true });

// Run each warehouse preview in its own draft with a fresh, count-free source.
async function officePreview(to: string, us_location?: { state: string; country: string }) {
  const context = await contextFor(
    readTestStack(),
    "dev@acme.com",
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  const repoDir = await repoWithModel();
  const columns = ["office_state", "office_city", "office_country", "revenue"].map((name) => ({
    name,
    type: "VARCHAR",
    pii: false,
  }));
  const warehouse = { table: "lake.marts.offices", columns, lookups: [] };
  await writeFile(
    join(repoDir, "model/cubes/offices.yml"),
    `cubes:
  - name: offices
    sql: |-
      SELECT * FROM (VALUES (1,'California','Los Angeles','US',100),(2,'ME','Portland','USA',40),
        (3,'OR','Portland','US',60),(4,'CA','Los Angeles','CA',10),(5,'MA','Not a place','US',12))
        f(id,office_state,office_city,office_country,revenue)
    meta: ${JSON.stringify({ mart: "offices", warehouse })}
    measures:
      - name: receipts
        sql: revenue
        type: sum
    dimensions:
      - name: id
        sql: id
        type: number
        primary_key: true
        public: false
      - name: region
        sql: office_state
        type: string
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`,
  );
  const result = resultOf(
    await runCommand(
      "cube.join.preview",
      { cube: "offices", to, ...(us_location ? { us_location } : {}) },
      { ...context, repoDir },
    ),
  );
  expect(await readFile(join(repoDir, "model/cubes/offices.yml"), "utf8")).not.toContain("dipper_");
  return result;
}

for (const [to, status, count] of [
  ["geo_states", "State", 4],
  ["geo_cities", "City and state", 3],
] as const) {
  it(`proposes a join to ${to} without a count or postal data`, async () => {
    const result = await officePreview(to);
    const coverage: unknown = expect.arrayContaining([{ status, count }]);
    expect(result).toMatchObject({
      suggested: { state: "office_state", country: "office_country" },
      coverage,
    });
  });
}

it("previews a state join using a dimension alias", async () => {
  const result = await officePreview("geo_states", { state: "region", country: "office_country" });
  const coverage: unknown = expect.arrayContaining([{ status: "State", count: 4 }]);
  expect(result).toMatchObject({ coverage });
});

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

it("previews private coordinates on the county reference without exposing either source", async () => {
  const { context, model, original } = await destinations();
  const result = resultOf(
    await runCommand("cube.join.preview", { ...coordinates, to: "geo_counties" }, context),
  );
  const coverage: unknown = expect.arrayContaining(
    ["Coordinates", "Unmatched", "Invalid coordinates", "Missing coordinates"].map((status) => ({
      status,
      count: 1,
    })),
  );
  expect(result).toMatchObject({ coverage, key: { rows: 3144, values: 3144 } });
  expect(JSON.stringify(result)).not.toContain("shipping_");
  expect(await model()).toBe(original);
});

for (const [index, to] of levels.entries()) {
  it(`adds ${to} with a single private coordinate lookup`, async () => {
    const { context, model } = await destinations(levels.slice(0, index));
    resultOf(await runCommand("cube.join.add", { ...coordinates, to }, context));
    const text = await model();
    expect(text.match(/WITH dipper_spans AS/g)).toHaveLength(1);
    expect(text).not.toContain("name: shipping_");
    expect(text).toContain("name: county_match");
    expect(text.includes("name: state_match")).toBe(to === "geo_states");
    const installed = await readFile(join(context.repoDir, `model/cubes/${to}.yml`), "utf8");
    expect(installed).toContain("subject_id");
    expect(withoutAddedIds(installed)).toBe(geoCubeText(to));
  });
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

it("previews ZIP and city coverage together through the real Cube draft", async () => {
  const context = await contextFor(
    readTestStack(),
    "dev@acme.com",
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  const repoDir = await repoWithModel();
  const columns = ["country", "city", "state", "zip"].map((name) => ({
    name,
    type: "VARCHAR",
    pii: name === "zip",
  }));
  const warehouse = { table: "lake.marts.geo_shipments", columns, lookups: [] };
  await writeFile(
    join(repoDir, "model/cubes/geo_shipments.yml"),
    `cubes:
  - name: geo_shipments
    sql: |-
      SELECT * FROM (VALUES
        (1,'US','NY','New York','10001'),
        (2,'US','PA',NULL,'16049'),
        (3,'US','PA','Parker','16049'),
        (4,'US','NY','New York','02108'),
        (5,'US','ME','Portland',NULL),
        (6,'US','ME',NULL,'04010')
      ) f(id,country,state,city,zip)
    meta: ${JSON.stringify({ mart: "geo_shipments", warehouse })}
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
  const result = resultOf(
    await runCommand(
      "cube.join.preview",
      {
        cube: "geo_shipments",
        to: "geo",
        us_location: { country: "country", zip: "zip", city: "city", state: "state" },
      },
      { ...context, repoDir },
    ),
  );
  const coverage: unknown = expect.arrayContaining(
    ["ZIP", "Ambiguous", "ZIP and city", "Conflicting", "City and state", "Outside metro"].map(
      (status) => ({ status, count: 1 }),
    ),
  );
  expect(result).toMatchObject({ coverageMeasure: "geo_shipments.count", coverage });
});
