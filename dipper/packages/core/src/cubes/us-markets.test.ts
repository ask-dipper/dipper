import { expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { openDuckDB } from "../db/duckdb.ts";
import { usLocationSql } from "./us-location.ts";
import { areaCodes } from "../geo/geo-file.ts";

function groups(row: string) {
  const parts = /^\('([A-Z|]+)','([0-9|]+)','(?:[0-9|]+)','([^']+)'\),?$/.exec(row);
  if (!parts) {
    throw new Error(`Bad lookup row: ${row.slice(0, 70)}`);
  }
  const [, states = "", options = "", tokens = ""] = parts;
  return { states, options, tokens };
}
function lookup(kind: string) {
  const sql = readFileSync(new URL(`./us-${kind}.sql`, import.meta.url), "utf8");
  const entries = new Map<string, string>();
  const codes = areaCodes("metro");
  for (const row of sql.trim().split("\n")) {
    const { states, options, tokens } = groups(row);
    for (const code of options.split("|")) {
      if (code !== "0" && !codes.has(code)) {
        throw new Error(`Unsupported metro ${code}`);
      }
    }
    for (const token of tokens.split(";")) {
      const key = kind === "cities" ? `${states}:${token}` : token;
      if (entries.has(key)) {
        throw new Error(`Repeated key ${key}`);
      }
      entries.set(key, options);
    }
  }
  return entries;
}
it("ships one set of metro candidates per Census ZIP area, never a majority guess", () => {
  const zip = lookup("zips");
  expect(zip.size).toBeGreaterThan(33000);
  expect(zip.get("02108")).toBe("14460");
  expect(zip.get("10001")).toBe("35620");
  expect(zip.get("16049")).toContain("|");
});
it("keeps city names state-specific, including the two Portlands and consolidated cities", () => {
  const places = lookup("cities");
  expect(places.size).toBeGreaterThan(29000);
  expect(places.get("ME:PORTLAND")).toBe("38860");
  expect(places.get("OR:PORTLAND")).toBe("38900");
  expect(places.get("TN:NASHVILLE")).toBe("34980");
  expect(places.get("CT:HARTFORD")).toBe("25540");
  expect(places.get("CA:LOS ANGELES")).toBe("31080");
  expect(places.has("CA:LOSANGELES")).toBe(false);
});

it("preserves city word boundaries while normalizing punctuation and repeated spaces", async () => {
  using resources = new DisposableStack();
  const db = await openDuckDB(resources, ":memory:", {});
  const sql = usLocationSql({
    warehouse: "duckdb",
    from: "(SELECT 'US' AS nation, 'CA' AS region, city FROM (VALUES ('Los   Angeles'),('Los-Angeles'),('Losangeles')) f(city))",
    location: { country: "nation", state: "region", city: "city" },
  });
  const rows = await db.runAndReadAll(
    `SELECT dipper_metro_code FROM (${sql}) ORDER BY 1 NULLS LAST`,
  );
  expect(rows.getRows()).toEqual([["31080"], ["31080"], [null]]);
});

it("resolves full state names, abbreviations and scoped county FIPS from unrelated field names", async () => {
  using resources = new DisposableStack();
  const db = await openDuckDB(resources, ":memory:", {});
  const from = `(SELECT * FROM (VALUES (1,'California','06001','US'),(2,'  ma ','25025','USA'),(3,'CA','06001','CA'),(4,'bogus','99999','US'),(5,'Ny','36061','United States')) f(id,territory,area,nation))`;
  for (const location of [
    { state: "territory", country: "nation" },
    { county_fips: "area", country: "nation" },
  ]) {
    const sql = usLocationSql({ warehouse: "duckdb", from, location });
    const rows = await db.runAndReadAll(`SELECT dipper_state_code FROM (${sql}) ORDER BY id`);
    expect(rows.getRows()).toEqual([["CA"], ["MA"], [null], [null], ["NY"]]);
  }
  const sql = usLocationSql({ warehouse: "duckdb", from, location: { county_fips: "area" } });
  expect(
    (
      await db.runAndReadAll(`SELECT dipper_county_code,dipper_metro_code FROM (${sql}) WHERE id=2`)
    ).getRows(),
  ).toEqual([["25025", "14460"]]);
});
it("hashes the coordinate join by latitude band instead of scanning every span per fact", async () => {
  using resources = new DisposableStack();
  const connection = await openDuckDB(resources, ":memory:", {});
  const sql = usLocationSql({
    warehouse: "duckdb",
    location: { latitude: "lat", longitude: "lng", country: "country" },
    from: "(SELECT i / 1000 AS lat, -i / 1000 AS lng, if(i%2=0,'US','CA') AS country FROM range(15000) t(i))",
  });
  const result = await connection.runAndReadAll(
    `EXPLAIN (FORMAT JSON) SELECT dipper_county_code, count(*) FROM (${sql}) GROUP BY 1`,
  );
  // The outermost join matches facts to spans. Unpacking the reference also
  // uses a hash join, so searching for one anywhere in the plan isn't enough.
  const plan = String(result.getRows()[0]?.[1]);
  expect(/"name":\s*"(\w+JOIN)"/.exec(plan)?.[1]).toBe("HASH_JOIN");
});

it("returns only safe interiors for coordinates, including rural points, Alaska, DC and Hawaii", async () => {
  using resources = new DisposableStack();
  const connection = await openDuckDB(resources, ":memory:", {});
  const location = { latitude: "lat", longitude: "lng" };
  const from = `(SELECT * FROM (VALUES
    (1,'40.7484','-73.9857'),(2,'37.7749','-122.4194'),(3,'38.9072','-77.0369'),
    (4,'58.3019','-134.4197'),(5,'21.3099','-157.8581'),(6,NULL,'-87'),
    (7,'99','-40'),(8,'0','0'),(9,'NaN','-73'),(10,'40.7484','-73.9857'),
    (11,'40.7484','not-a-number'),(12,'39.0','-102.04635'),
    (13,'37.71484375','-122.4')) f(id,lat,lng))`;
  const sql = usLocationSql({ warehouse: "duckdb", location, from });
  const result = await connection.runAndReadAll(
    `SELECT id,dipper_state_code,dipper_county_code,dipper_metro_code,dipper_metro_match FROM (${sql}) ORDER BY id`,
  );
  expect(result.getRows()).toEqual([
    [1, "NY", "36061", "35620", "Coordinates"],
    [2, "CA", "06075", "41860", "Coordinates"],
    [3, "DC", "11001", "47900", "Coordinates"],
    [4, "AK", "02110", null, "Outside metro"],
    [5, "HI", "15003", "46520", "Coordinates"],
    [6, null, null, null, "Missing coordinates"],
    [7, null, null, null, "Invalid coordinates"],
    [8, null, null, null, "Unmatched"],
    [9, null, null, null, "Invalid coordinates"],
    [10, "NY", "36061", "35620", "Coordinates"],
    [11, null, null, null, "Invalid coordinates"],
    [12, null, null, null, "Unmatched"],
    // Exactly 9655/256: two adjacent San Francisco spans share this edge.
    [13, "CA", "06075", "41860", "Coordinates"],
  ]);
  const countries = usLocationSql({
    warehouse: "duckdb",
    location: { ...location, country: "nation" },
    from: `(SELECT 40.7484 AS lat,-73.9857 AS lng,nation FROM (VALUES ('USA'),(' United States '),('CA'),(NULL)) countries(nation))`,
  });
  const scoped = await connection.runAndReadAll(
    `SELECT dipper_metro_match,dipper_state_code FROM (${countries}) ORDER BY 1`,
  );
  expect(scoped.getRows()).toEqual([
    ["Coordinates", "NY"],
    ["Coordinates", "NY"],
    ["Missing country", null],
    ["Outside US", null],
  ]);
});
it("keeps one row per order, normalizes ZIP+4, rejects contradictions and resolves only clear matches", async () => {
  using resources = new DisposableStack();
  const connection = await openDuckDB(resources, ":memory:", {});
  await connection.run(`CREATE TABLE facts AS SELECT * FROM (VALUES
 (1,' us ','ma',' Boston ','02108-1234'),
 (2,'US','MA','Boston','10001'),
 (3,'US','PA',NULL,'16049'),
 (4,'US','PA','Parker','16049'),
 (5,'US','PA','Philadelphia','16049'),
 (6,'US','OR','PORTLAND','00000'),
 (7,'CA','OR','Portland','97201'),
 (8,NULL,NULL,NULL,'10001'),
 (9,'US',NULL,NULL,'2108'),
 (10,'US',NULL,NULL,'100011234'),
 (11,'US',NULL,NULL,'04010'),
 (12,'US','ME','Portland',NULL),
 (13,'US','AL','Oxford',NULL),
 (14,'US','MA','Boston','99999'),
 (15,'US','California',NULL,NULL),
 (16,'US','GA','Unknown city','36855')
 ) AS f(id,country,state,city,zip)`);
  const location = { country: "country", city: "city", state: "state", zip: "zip" };
  const sql = usLocationSql({ from: "facts", location, warehouse: "duckdb" });
  const result = await connection.runAndReadAll(
    `SELECT id,dipper_metro_match,dipper_metro_code FROM (${sql}) ORDER BY id`,
  );
  expect(result.getRows()).toEqual([
    [1, "ZIP", "14460"],
    [2, "Conflicting", null],
    [3, "Ambiguous", null],
    [4, "ZIP and city", "38300"],
    [5, "Conflicting", null],
    [6, "City and state", "38900"],
    [7, "Outside US", null],
    [8, "Missing country", null],
    [9, "Unmatched", null],
    [10, "ZIP", "35620"],
    [11, "Outside metro", null],
    [12, "City and state", "38860"],
    [13, "Ambiguous", null],
    [14, "City and state", "14460"],
    [15, "Unmatched", null],
    [16, "Outside metro", null],
  ]);
  const states = await connection.runAndReadAll(
    `SELECT dipper_state_code,dipper_state_match,dipper_county_code FROM (${sql}) WHERE id IN (2,15,16) ORDER BY id`,
  );
  expect(states.getRows()).toEqual([
    [null, "Conflicting", null],
    ["CA", "State", null],
    ["GA", "ZIP and state", null],
  ]);
  const areas = await connection.runAndReadAll(
    `SELECT id,dipper_state_code,dipper_county_code,dipper_county_match FROM (${sql}) WHERE id IN (1,2,3,6,10,12) ORDER BY id`,
  );
  expect(areas.getRows()).toEqual([
    [1, "MA", "25025", "ZIP"],
    [2, null, null, "Conflicting"],
    [3, "PA", null, "Ambiguous"],
    [6, "OR", null, "Ambiguous"],
    [10, "NY", "36061", "ZIP"],
    [12, "ME", "23005", "City and state"],
  ]);
  for (const fields of [
    { country: "country", zip: "zip" },
    { country: "country", city: "city", state: "state" },
  ]) {
    const single = usLocationSql({ from: "facts", location: fields, warehouse: "duckdb" });
    const rows = await connection.runAndReadAll(
      `SELECT dipper_metro_code FROM (${single}) WHERE id=1`,
    );
    expect(rows.getRows()).toEqual([["14460"]]);
  }
});
