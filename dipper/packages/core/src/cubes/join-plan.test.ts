import { expect, it } from "bun:test";
import type { Mart } from "../marts/dbt.ts";
import { cubesIn } from "../model/model.ts";
import { planJoinIn } from "./join-plan.ts";

const model = cubesIn(
  "shipping.yml",
  `cubes:
  - name: shipments
    sql_table: lake.fct_shipments
    measures:
      - name: count
        type: count
  - name: services
    sql_table: lake.dim_services
    dimensions:
      - name: id
        type: string
        sql: service_key
        primary_key: true
      - name: carrier
        type: string
        sql: carrier
`,
);
const services: Mart = {
  name: "dim_services",
  file: "models/shipping.yml",
  layer: "mart",
  columns: [
    { name: "region", unique: false, notNull: true },
    { name: "code", unique: false, notNull: true },
  ],
  uniqueTogether: [["code", "region"]],
};
const join = {
  cube: "shipments",
  to: "services",
  columns: [
    { column: "region", to_column: "region" },
    { column: "service", to_column: "code" },
  ],
};

it("uses a composite dbt test in either column order without promising another count", () => {
  const plan = planJoinIn("duckdb", { model, marts: [services] }, join);
  expect(plan.tested).toBe(true);
  expect(plan.keyCheck).toBeUndefined();
  expect(plan.warnings.join(" ")).toContain("no match");
  expect(plan.warnings.join(" ")).not.toContain("Cube counts");
  expect(plan.sql).toBe("{CUBE}.region = {services}.region AND {CUBE}.service = {services}.code");
  expect(plan.check).toEqual({
    measures: ["shipments.count"],
    dimensions: ["services.carrier"],
    limit: 1,
  });
});

it("counts the combination when a column can be empty, even with a uniqueness test", () => {
  const columns = services.columns.map((column) => ({
    ...column,
    notNull: column.name !== "code",
  }));
  const plan = planJoinIn("duckdb", { model, marts: [{ ...services, columns }] }, join);
  expect(plan.tested).toBe(false);
  expect(plan.keyCheck?.text).toContain("CASE WHEN region IS NOT NULL AND code IS NOT NULL");
  expect(plan.warnings.join(" ")).toContain("Cube counts");
});

it("refuses the same unquoted column twice on either side without dbt", () => {
  for (const pair of [
    { column: "REGION", to_column: "code" },
    { column: "service", to_column: "Region" },
  ]) {
    const columns = [{ column: "region", to_column: "region" }, pair];
    expect(() => planJoinIn("snowflake", { model, marts: [] }, { ...join, columns })).toThrow(
      /named more than once/,
    );
  }
});
