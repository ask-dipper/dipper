import { describe, expect, it } from "bun:test";
import { schemaOf } from "./schema.ts";

const models = {
  acme: {
    "+materialized": "view",
    marts: {
      "+schema": "marts",
      utilities: { "+schema": "marts_utilities", dim_calendar: { schema: "calendar" } },
      finance: { "+schema": "{{ 'dev' if target.name == 'dev' else 'finance' }}" },
    },
  },
  other_package: { "+schema": "elsewhere" },
};

describe("schemaOf", () => {
  it("takes the most specific +schema in dbt_project.yml for the model's folder", () => {
    expect(schemaOf({ name: "acme", models }, ["marts", "orders", "fct_orders"], "")).toBe("marts");
    expect(schemaOf({ name: "acme", models }, ["marts", "utilities", "dim_dates"], "")).toBe(
      "marts_utilities",
    );
    expect(schemaOf({ name: "acme", models }, ["marts", "utilities", "dim_calendar"], "")).toBe(
      "calendar",
    );
  });

  it("prefers the schema the model's own config() names", () => {
    const sql =
      "{{\n  config(\n    materialized='table',\n    schema=\"z04_ops\",\n  )\n}}\nselect 1";
    expect(schemaOf({ name: "acme", models }, ["marts", "ops", "fct_traffic"], sql)).toBe(
      "z04_ops",
    );
  });

  it("names none where the project doesn't, or where Jinja decides it", () => {
    expect(schemaOf({ name: "acme", models }, ["staging", "stg_orders"], "")).toBeUndefined();
    expect(
      schemaOf({ name: "acme", models }, ["marts", "finance", "fct_refunds"], ""),
    ).toBeUndefined();
    expect(schemaOf({ models }, ["marts", "fct_orders"], "")).toBeUndefined();
  });
});
