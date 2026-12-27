import { expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stringify } from "yaml";
import { geoCubeText, isBuiltinReference } from "../geo/geo-file.ts";
import { withMemberIds, withoutAddedIds } from "../model/subject-ids.ts";
import { locationJoin } from "../cubes/location-join.ts";
import { usLocationSql } from "../cubes/us-location.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { cubesIn } from "../model/model.ts";
import { relationMart } from "../model/warehouse.ts";
import { runCommand } from "../registry.ts";
import { resultOf } from "../calls/command.ts";
import { authorIn, ordersIn, repoWithModel, resetCube, reviewed } from "../test/metric-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);
const ask = { cube: "orders", to: "geo", column: "cbsa", to_column: "metro_code" };
const file = "model/cubes/geo.yml";

const location = { country: "country", city: "city", state: "state", zip: "shipping_zip" };
const match = { cube: "orders", to: "geo", us_location: location };

const ORDERS = { "orders.count": "Orders" };
/** Cube's count of the metro reference's rows and keys, which match. */
const METRO_KEYS = cubeReply([{ "geo.dipper_rows": 387, "geo.dipper_keys": 387 }], {
  measures: { "geo.dipper_rows": "Rows", "geo.dipper_keys": "Keys" },
});

async function locationRepo() {
  const repo = await repoWithModel();
  const columns = ["country", "state", "city", "cost", "shipping_zip", "customer_email"].map(
    (name) => ({
      name,
      type: "VARCHAR",
      pii: name === "shipping_zip" || name === "customer_email",
    }),
  );
  const text = (await ordersIn(repo)).replace(
    "    sql_table: lake.marts.fct_orders",
    `    sql: SELECT * FROM lake.marts.fct_orders WHERE active
    meta: ${JSON.stringify({ mart: "fct_orders", warehouse: { table: "lake.marts.fct_orders", columns, lookups: [] } })}`,
  );
  await writeFile(join(repo, "model/cubes/orders.yml"), text);
  return repo;
}

it("keeps ZIPs inside reviewed source SQL, previews coverage, and adds the same many-to-one join", async () => {
  const repo = await locationRepo();
  const who = authorIn(fake, "omar@acme.com", repo);
  fake.draftMembers.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.metro_match", kind: "dimension", type: "string" },
    { name: "geo.metro", kind: "dimension", type: "string" },
    { name: "geo.dipper_rows", kind: "measure" },
    { name: "geo.dipper_keys", kind: "measure" },
  ]);
  const run = async (command: string) => {
    fake.replies.push(
      METRO_KEYS,
      cubeReply([{ "orders.count": 3, "geo.metro": "Boston" }], {
        measures: ORDERS,
        dimensions: { "geo.metro": "Metro" },
      }),
    );
    if (command === "cube.join.preview") {
      fake.replies.push(
        cubeReply(
          [
            { "orders.count": 3, "orders.metro_match": "ZIP" },
            { "orders.count": 1, "orders.metro_match": "Ambiguous" },
          ],
          { measures: ORDERS, dimensions: { "orders.metro_match": "Status" } },
        ),
      );
    }
    const result = resultOf(await runCommand(command, match, who));
    expect(JSON.stringify(result)).not.toContain("shipping_zip");
    return result;
  };
  expect(await run("cube.join.preview")).toMatchObject({
    coverage: [
      { status: "ZIP", count: 3 },
      { status: "Ambiguous", count: 1 },
    ],
  });
  expect(await ordersIn(repo)).not.toContain("metro_match");
  await run("cube.join.add");
  const text = await ordersIn(repo);
  expect(text).toContain("WHERE active");
  expect(text).toContain("name: metro_match");
  expect(text).toContain("us_match: {version: 2,");
  expect(text).toContain("{CUBE}.dipper_metro_code = {geo}.metro_code");
  expect(text).not.toContain("name: shipping_zip");
  fake.replies.push(cubeReply([{ "orders.count": 4 }], { measures: ORDERS }));
  resultOf(await runCommand("cube.join.remove", { cube: "orders", to: "geo" }, who));
  const restored = await ordersIn(repo);
  expect(restored).not.toContain("metro_match");
  expect(restored).toContain("SELECT * FROM lake.marts.fct_orders WHERE active");
});

it("recognizes the original metro reference but never trusts a tag on custom SQL", () => {
  const tagged = geoCubeText();
  const original = tagged.replace(
    "    meta: { reference: { id: us_metros, version: 1, vintage: 2024 } }\n",
    "",
  );
  expect(original).not.toBe(tagged);
  expect(isBuiltinReference("geo", original)).toBe(true);
  expect(isBuiltinReference("geo", tagged)).toBe(true);
  expect(isBuiltinReference("geo", tagged.replace("Abilene", "Custom"))).toBe(false);
  expect(isBuiltinReference("geo", original.replace("Abilene", "Custom"))).toBe(false);
});

it("recognizes an installed reference once its members have stable IDs", () => {
  for (const name of ["geo", "geo_states", "geo_counties"] as const) {
    const installed = withMemberIds(`model/cubes/${name}.yml`, geoCubeText(name), "");
    expect(installed).not.toBe(geoCubeText(name));
    expect(isBuiltinReference(name, installed)).toBe(true);
    expect(isBuiltinReference(name, installed.replace("July 1", "July 2"))).toBe(false);
  }
});

it("only ignores member IDs, not text inside the reference SQL", () => {
  const reference = geoCubeText();
  const changed = reference.replace(
    "    sql: |-\n",
    "    sql: |-\n        meta:\n          subject_id: 759378ab-0df2-4c61-959b-f462b72ab187\n",
  );
  expect(changed).not.toBe(reference);
  expect(isBuiltinReference("geo", changed)).toBe(false);
});

it("only accepts reviewed location inputs and never treats arbitrary PII or a hidden column as a ZIP", async () => {
  const who = authorIn(fake, "omar@acme.com", await locationRepo());
  for (const bad of [
    { zip: "customer_email" },
    { city: "cost" },
    { country: "customer_email" },
    { zip: "unreviewed_zip" },
  ]) {
    const response = await runCommand(
      "cube.join.preview",
      { ...match, us_location: { ...location, ...bad } },
      who,
    );
    expect(response).toMatchObject({ ok: false, error: { code: "forbidden" } });
  }
});

it("shares a previously installed coordinate lookup without rewriting its SQL", () => {
  const fields = { latitude: "lat", longitude: "lng", country: "country" };
  // Reconstruct the released wrapper without duplicating the 2 MB Census reference.
  const sql = usLocationSql({ warehouse: "duckdb", from: "facts", location: fields }).replace(
    /LEFT JOIN dipper_spans s ON [\s\S]*?(?=\n {6}AND p\.dipper_lng)/,
    `LEFT JOIN dipper_spans s ON p.dipper_country='US'
      AND FLOOR(p.dipper_lat*64)=FLOOR(s.band*64/s.steps)
      AND FLOOR(p.dipper_lat*s.steps)=s.band`,
  );
  const sql_hash = "c317345e17bfd2b0dbd6ee7ece11a65669781a1bab4ded92a38cf48c09c9fe28";
  expect(hashOf(sql)).toBe(sql_hash);
  const us_match = {
    version: 2,
    levels: ["county"],
    table: true,
    sql_hash,
    source_start: sql.indexOf("FROM facts f") + 5,
    source_length: "facts".length,
  };
  const path = "model/cubes/facts.yml";
  const text = stringify(
    {
      cubes: [
        {
          name: "facts",
          sql,
          meta: { mart: "facts", us_match },
          dimensions: [{ name: "county_match", type: "string", sql: "dipper_county_match" }],
        },
      ],
    },
    { lineWidth: 0 },
  );
  const [facts] = cubesIn(path, text);
  const [states] = cubesIn("model/cubes/geo_states.yml", geoCubeText("geo_states"));
  if (!facts || !states) {
    throw new Error("Missing coordinate test cubes");
  }
  const columns = ["lat", "lng", "country", "other_lat"].map((name) => ({
    name,
    pii: name !== "country",
    type: "VARCHAR",
  }));
  const mart = relationMart({ table: "facts", columns }, path);
  const extend = (latitude: string) =>
    locationJoin("duckdb", [facts, states], facts, states, mart, { ...fields, latitude });
  const [extended] = cubesIn(path, extend("lat").text);
  expect(hashOf(extended?.cube.sql ?? "")).toBe(sql_hash);
  expect(extended?.cube.meta).toMatchObject({ us_match: { levels: ["county", "state"] } });
  expect(() => extend("other_lat")).toThrow("same location columns");
});

it("rejects incomplete or disguised coordinate pairs before a warehouse query", async () => {
  const who = authorIn(fake, "omar@acme.com", await locationRepo());
  for (const fields of [
    { latitude: "city" },
    { latitude: "customer_email", longitude: "shipping_zip" },
    { latitude: "cost", longitude: "city" },
  ]) {
    const result = await runCommand("cube.join.preview", { ...match, us_location: fields }, who);
    expect(result.ok).toBe(false);
  }
});
it("previews and installs the reference alongside the first explicit metro join", async () => {
  const repo = await repoWithModel();
  await reviewed(repo, "orders", [{ name: "cbsa", pii: false }]);
  const who = authorIn(fake, "omar@acme.com", repo);
  const target = join(repo, file);
  fake.draftMembers.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "geo.metro", kind: "dimension", type: "string" },
    { name: "geo.dipper_rows", kind: "measure" },
    { name: "geo.dipper_keys", kind: "measure" },
  ]);
  for (const command of ["cube.join.preview", "cube.join.add"]) {
    fake.replies.push(
      METRO_KEYS,
      cubeReply([{ "orders.count": 1, "geo.metro": "New York" }], {
        measures: ORDERS,
        dimensions: { "geo.metro": "Metro" },
      }),
    );
    const result = resultOf(await runCommand(command, ask, who));
    expect(JSON.stringify(result)).toContain("US metro");
    expect(existsSync(target)).toBe(command === "cube.join.add");
  }
  expect(await ordersIn(repo)).toContain("{geo}.metro_code");
  const installed = await readFile(target, "utf8");
  expect(installed).toContain("subject_id");
  expect(withoutAddedIds(installed)).toBe(await readFile(join("fixtures/client", file), "utf8"));
});

it("refuses personal and restricted source columns before exposing them through geo", async () => {
  const repo = await repoWithModel();
  const who = authorIn(fake, "omar@acme.com", repo);
  for (const column of ["customer_email", "cost", "CUSTOMER_EMAIL"]) {
    const result = await runCommand(
      "cube.join.preview",
      { ...ask, column, to_column: column === "CUSTOMER_EMAIL" ? "METRO_CODE" : ask.to_column },
      who,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "forbidden" } });
  }
  expect(existsSync(join(repo, file))).toBe(false);
});

it("protects state and county keys even on the first automatic installation", async () => {
  const repo = await repoWithModel();
  const who = authorIn(fake, "omar@acme.com", repo);
  for (const [to, key] of [
    ["geo_states", "state_code"],
    ["geo_counties", "county_code"],
  ] as const) {
    for (const column of ["customer_email", "cost", "shipping_zip"]) {
      const result = await runCommand(
        "cube.join.preview",
        { cube: "orders", to, column, to_column: key },
        who,
      );
      expect(result).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
    expect(existsSync(join(repo, `model/cubes/${to}.yml`))).toBe(false);
  }
});

it("does not take over an occupied geo model path", async () => {
  const repo = await repoWithModel();
  const target = join(repo, file);
  const text = "cubes: []\n";
  await writeFile(target, text);
  const response = await runCommand("cube.join.add", ask, authorIn(fake, "omar@acme.com", repo));
  expect(response.ok).toBe(false);
  expect(await readFile(target, "utf8")).toBe(text);
});
