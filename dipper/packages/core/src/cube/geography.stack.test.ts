import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { geoCubeText } from "../geo/geo-file.ts";
import { planJoinIn } from "../cubes/join-plan.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { cubesIn } from "../model/model.ts";
import { warehouseMarts } from "../model/warehouse.ts";
import { requestFor } from "../query/request.ts";
import { loadMembers, loadQuery, plannedSql } from "./client.ts";
import type { CubeQuery } from "./schema.ts";

const config = readTestStack();
const { cube } = config;

it("keeps matching out of ordinary orders and sales queries, including product breakdowns", async () => {
  for (const query of [
    { measures: ["orders.count"] },
    {
      measures: ["orders.order_value"],
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          granularity: "day",
          dateRange: ["2025-01-01", "2025-01-31"],
        },
      ],
    },
    { measures: ["sales.net_revenue"], dimensions: ["products.product"] },
    { measures: ["sales.net_revenue"], dimensions: ["orders.sales_channel"] },
    { measures: ["orders.count"], dimensions: ["geo_cities.city_code"] },
  ] satisfies CubeQuery[]) {
    const sql = await plannedSql(cube, query);
    expect(sql.includes("dipper_candidates")).toBe(false);
    expect(sql.includes("shipping_zip")).toBe(false);
  }
});

it("runs matching once for maps, coverage, and filters without exposing its inputs", async () => {
  const measures = ["orders.count"];
  for (const query of [
    {
      measures,
      dimensions: ["geo.metro_code", "geo_counties.county_code", "geo_states.state_code"],
    },
    { measures, dimensions: ["orders.metro_match"] },
    { measures, filters: [{ member: "orders.state_match", operator: "set" as const }] },
  ]) {
    const sql = await plannedSql(cube, query);
    expect(sql.match(/WITH cities AS/gi)?.length).toBe(1);
  }
  const members = await loadMembers(cube, ["everyone"]);
  expect([...members.keys()].some((name) => name.startsWith("dipper_us_"))).toBe(false);
  expect(members.has("orders.metro_match")).toBe(true);
  expect(members.has("orders.shipping_zip")).toBe(false);
});

it("prunes a coordinate draft for totals and preserves repeated and missing locations on demand", async () => {
  const context = await contextFor(config, "dev@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const file = "model/cubes/visits.yml";
  const columns = ["lat", "lng"].map((name) => ({ name, type: "DOUBLE", pii: true }));
  const warehouse = { table: "lake.marts.visits", columns, lookups: [] };
  const visits = cubesIn(
    file,
    `cubes:
  - name: visits
    sql: |-
      SELECT * FROM (VALUES (1,40.7484,-73.9857),(2,40.7484,-73.9857),
        (3,NULL,NULL),(4,NULL,NULL),(5,38.9072,-77.0369)) f(id,lat,lng)
      WHERE f."id" < 5
    meta: ${JSON.stringify({ mart: "visits", warehouse })}
    dimensions:
      - name: id
        sql: id
        type: number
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
  const states = cubesIn("model/cubes/geo_states.yml", geoCubeText("geo_states"));
  const draft = planJoinIn(
    "duckdb",
    { model: [...visits, ...states], marts: visits.flatMap((v) => warehouseMarts(v.cube)) },
    {
      cube: "visits",
      to: "geo_states",
      us_location: { latitude: "lat", longitude: "lng" },
    },
  );
  await withCubeDraft(context, draft, async (connection) => {
    const measures = ["visits.count"];
    const total = await plannedSql(connection, { measures });
    expect(total.includes("dipper_spans")).toBe(false);
    const query = { measures, dimensions: ["visits.state_match", "geo_states.state_code"] };
    const sql = await plannedSql(connection, query);
    expect(sql.match(/WITH dipper_spans AS/gi)?.length).toBe(1);
    const { rows } = await loadQuery(connection, requestFor(context, query));
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      "visits.count": 2,
      "visits.state_match": "Coordinates",
      "geo_states.state_code": "NY",
    });
    expect(rows).toContainEqual({
      "visits.count": 2,
      "visits.state_match": "Missing coordinates",
      "geo_states.state_code": null,
    });
  });
});

it("keeps a quoted lookup column used by another cube's join", async () => {
  const context = await contextFor(config, "dev@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const file = "model/cubes/regions.yml";
  const text = `cubes:
  - name: regions
    sql: "SELECT 'AK' AS code"
    dimensions:
      - {name: code, type: string, sql: code, primary_key: true, public: true}
    joins:
      - name: orders
        relationship: one_to_many
        sql: '{CUBE}.code = {orders}."DIPPER_STATE_CODE"'
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`;
  await withCubeDraft(context, { file, text }, async (connection) => {
    const query = { measures: ["orders.count"], dimensions: ["regions.code"] };
    const sql = await plannedSql(connection, query);
    expect(sql.includes("dipper_candidates")).toBe(true);
    const { rows } = await loadQuery(connection, requestFor(context, query));
    expect(rows.some((row) => row["regions.code"] === "AK")).toBe(true);
  });
});
