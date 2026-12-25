import { expect, it } from "bun:test";
import { openDuckDB } from "../db/duckdb.ts";
import { cubesIn } from "../model/model.ts";
import { geoCubeText } from "../geo/geo-file.ts";

it("gives each Census place one code and excludes repeated name keys from city joins", async () => {
  using resources = new DisposableStack();
  const db = await openDuckDB(resources, ":memory:", {});
  const [located] = cubesIn("geo_cities.yml", geoCubeText("geo_cities"));
  if (located?.cube.sql === undefined) {
    throw new Error("Missing city SQL");
  }
  const result = await db.runAndReadAll(`
    SELECT count(*)::INT,count(DISTINCT city_code)::INT,count(DISTINCT state_code)::INT,
      count(city_key)=count(DISTINCT city_key),count(city_key)<count(*)
      FROM (${located.cube.sql})`);
  expect(result.getRows()).toEqual([[32041, 32041, 51, true, true]]);
  const la = await db.runAndReadAll(
    `SELECT city_key FROM (${located.cube.sql}) WHERE city_code='0644000'`,
  );
  expect(la.getRows()).toEqual([["CA:LOS ANGELES"]]);
});

it("reconciles every county-equivalent with one state in both Census years", async () => {
  using resources = new DisposableStack();
  const db = await openDuckDB(resources, ":memory:", {});
  for (const name of ["geo_states", "geo_counties"] as const) {
    const [located] = cubesIn(name, geoCubeText(name));
    if (located?.cube.sql === undefined) {
      throw new Error("Missing geography SQL");
    }
    await db.run(`CREATE VIEW ${name} AS ${located.cube.sql}`);
  }
  const summary = await db.runAndReadAll(`
    SELECT count(*)::INT, count(DISTINCT state_code)::INT, count(DISTINCT state_fips)::INT,
      sum(population_2024)::INT FROM geo_states`);
  expect(summary.getRows()).toEqual([[51, 51, 51, 340110988]]);
  const counties = await db.runAndReadAll(`
    SELECT count(*)::INT,count(DISTINCT county_code)::INT,
      count(*) FILTER (WHERE length(county_code)<>5 OR left(county_code,2)<>state_fips)::INT
    FROM geo_counties`);
  expect(counties.getRows()).toEqual([[3144, 3144, 0]]);
  const differences = await db.runAndReadAll(`
    SELECT state_code FROM geo_states s FULL JOIN (
      SELECT state_code,state_fips,sum(population_2020) AS old_pop,sum(population_2024) AS recent
      FROM geo_counties GROUP BY state_code,state_fips
    ) c USING (state_code,state_fips)
    WHERE population_2020 IS DISTINCT FROM old_pop OR population_2024 IS DISTINCT FROM recent`);
  expect(differences.getRows()).toEqual([]);
  const dc = await db.runAndReadAll(
    "SELECT state_code,county FROM geo_counties WHERE county_code='11001'",
  );
  expect(dc.getRows()).toEqual([["DC", "District of Columbia"]]);
});
