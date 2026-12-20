import { expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stringify } from "yaml";
import { geoCubeText, isBuiltinMetro } from "../cubes/geo-file.ts";
import { locationJoin } from "../cubes/location-join.ts";
import { usLocationSql } from "../cubes/us-location.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { cubesIn } from "../model/model.ts";
import { relationMart } from "../model/warehouse.ts";
import { runCommand } from "../registry.ts";
import { authorIn, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);
const ask = { cube: "orders", to: "geo", column: "cbsa", to_column: "metro_code" };
const file = "model/cubes/geo.yml";

const location = { country: "country", city: "city", state: "state", zip: "shipping_zip" };
const match = { cube: "orders", to: "geo", us_location: location };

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
      {
        annotation: {
          measures: {
            "geo.dipper_keys": { type: "number", title: "Keys" },
            "geo.dipper_rows": { type: "number", title: "Rows" },
          },
          dimensions: {},
          timeDimensions: {},
        },
        data: [{ "geo.dipper_rows": 387, "geo.dipper_keys": 387 }],
      },
      {
        annotation: {
          measures: { "orders.count": { type: "number", title: "Orders" } },
          dimensions: { "geo.metro": { type: "string", title: "Metro" } },
          timeDimensions: {},
        },
        data: [{ "orders.count": 3, "geo.metro": "Boston" }],
      },
    );
    if (command === "cube.join.preview") {
      fake.replies.push({
        annotation: {
          measures: { "orders.count": { type: "number", title: "Orders" } },
          dimensions: { "orders.metro_match": { type: "string", title: "Status" } },
          timeDimensions: {},
        },
        data: [
          { "orders.count": 3, "orders.metro_match": "ZIP" },
          { "orders.count": 1, "orders.metro_match": "Ambiguous" },
        ],
      });
    }
    const result = await runCommand(command, match, who);
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(JSON.stringify(result.result)).not.toContain("shipping_zip");
    return result.result;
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
  fake.replies.push({
    annotation: {
      measures: { "orders.count": { type: "number", title: "Orders" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.count": 4 }],
  });
  const removed = await runCommand("cube.join.remove", { cube: "orders", to: "geo" }, who);
  if (!removed.ok) {
    throw new Error(removed.error.message);
  }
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
  expect(isBuiltinMetro(original)).toBe(true);
  expect(isBuiltinMetro(tagged)).toBe(true);
  expect(isBuiltinMetro(tagged.replace("Abilene", "Custom"))).toBe(false);
  expect(isBuiltinMetro(original.replace("Abilene", "Custom"))).toBe(false);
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
      {
        annotation: {
          measures: {
            "geo.dipper_rows": { type: "number", title: "Rows" },
            "geo.dipper_keys": { type: "number", title: "Keys" },
          },
          dimensions: {},
          timeDimensions: {},
        },
        data: [{ "geo.dipper_rows": 387, "geo.dipper_keys": 387 }],
      },
      {
        annotation: {
          measures: { "orders.count": { type: "number", title: "Orders" } },
          dimensions: { "geo.metro": { type: "string", title: "Metro" } },
          timeDimensions: {},
        },
        data: [{ "orders.count": 1, "geo.metro": "New York" }],
      },
    );
    const response = await runCommand(command, ask, who);
    if (!response.ok) {
      throw new Error(response.error.message);
    }
    expect(JSON.stringify(response.result)).toContain("US metro");
    expect(existsSync(target)).toBe(command === "cube.join.add");
  }
  expect(await ordersIn(repo)).toContain("{geo}.metro_code");
  expect(await readFile(target, "utf8")).toBe(
    await readFile(join("fixtures/client", file), "utf8"),
  );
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

it("offers the metro readiness check to developers, not viewers without a join", async () => {
  const repo = await repoWithModel();
  const list = async (email: string) => {
    const response = await runCommand("home.offer.list", {}, authorIn(fake, email, repo));
    if (!response.ok) {
      throw new Error(response.error.message);
    }
    return JSON.stringify(response.result);
  };
  expect(await list("sam@acme.com")).not.toContain("metro-map");
  expect(await list("omar@acme.com")).toContain("metro-map");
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
