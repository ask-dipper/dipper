import { describe, expect, it } from "bun:test";
import { buildMartRowsQuery } from "./rows-query.ts";

const TABLE = {
  catalog: "lake",
  schema: "marts",
  name: "fct_sales",
  columns: {
    order_id: "VARCHAR",
    action_type: "VARCHAR",
    line_type: "VARCHAR",
    quantity: "INTEGER",
    gross_sales_amount: "DECIMAL",
    is_cancelled: "BOOLEAN",
    happened_at: "TIMESTAMP",
  },
};

describe("buildMartRowsQuery (#172)", () => {
  it("answers 'which action_type values have negative quantity on PRODUCT lines, and how many rows each' in one call", () => {
    const built = buildMartRowsQuery(TABLE, {
      rows: 20,
      where: [
        { column: "line_type", operator: "equals", values: ["PRODUCT"] },
        { column: "quantity", operator: "lt", values: [0] },
      ],
      groupBy: ["action_type"],
      count: true,
    });
    expect(built.sql).toBe(
      `select "action_type", count(*) as "__dipper_row_count" from "lake"."marts"."fct_sales" where "line_type" in ('PRODUCT') and "quantity" < 0 group by "action_type" order by "__dipper_row_count" desc limit 20`,
    );
    expect(built.selected).toEqual([{ name: "action_type", type: "VARCHAR" }]);
    expect(built.countAlias).toBe("__dipper_row_count");
  });

  it("supports picking columns, ordering, and diverse filter operators with safe escaping", () => {
    const built = buildMartRowsQuery(TABLE, {
      rows: 10,
      columns: ["order_id", "quantity"],
      where: [
        { column: "action_type", operator: "contains", values: ["o'reilly"] },
        { column: "is_cancelled", operator: "equals", values: [false] },
        { column: "gross_sales_amount", operator: "set" },
        { column: "happened_at", operator: "inDateRange", values: ["2026-01-01", "2026-01-31"] },
      ],
      order: { column: "quantity", direction: "desc" },
    });
    expect(built.sql).toBe(
      `select "order_id", "quantity" from "lake"."marts"."fct_sales" where (lower(cast("action_type" as varchar)) like lower('%o''reilly%')) and "is_cancelled" in (FALSE) and "gross_sales_amount" is not null and ("happened_at" >= '2026-01-01' and "happened_at" <= '2026-01-31') order by "quantity" desc limit 10`,
    );
    expect(built.selected).toEqual([
      { name: "order_id", type: "VARCHAR" },
      { name: "quantity", type: "INTEGER" },
    ]);
  });

  it("supports grouping by two columns with custom ordering", () => {
    const built = buildMartRowsQuery(TABLE, {
      rows: 50,
      groupBy: ["action_type", "line_type"],
      order: { column: "action_type", direction: "asc" },
    });
    expect(built.sql).toContain(`group by "action_type", "line_type" order by "action_type" asc`);
    expect(built.selected).toEqual([
      { name: "action_type", type: "VARCHAR" },
      { name: "line_type", type: "VARCHAR" },
    ]);
    expect(built.countAlias).toBe("__dipper_row_count");
  });

  it("refuses unknown columns in columns, where, order, and group_by", () => {
    expect(() => buildMartRowsQuery(TABLE, { rows: 5, columns: ["nope"] })).toThrow(
      /has no column nope/,
    );
    expect(() =>
      buildMartRowsQuery(TABLE, {
        rows: 5,
        where: [{ column: "nope", operator: "set" }],
      }),
    ).toThrow(/has no column nope/);
    expect(() => buildMartRowsQuery(TABLE, { rows: 5, order: { column: "nope" } })).toThrow(
      /has no column nope/,
    );
    expect(() => buildMartRowsQuery(TABLE, { rows: 5, groupBy: ["nope"] })).toThrow(
      /has no column nope/,
    );
  });

  it("validates filter values and incompatible option combinations", () => {
    expect(() =>
      buildMartRowsQuery(TABLE, {
        rows: 5,
        where: [{ column: "quantity", operator: "lt", values: ["not-a-number"] }],
      }),
    ).toThrow(/numeric column quantity/);
    expect(() =>
      buildMartRowsQuery(TABLE, {
        rows: 5,
        where: [{ column: "quantity", operator: "set", values: [1] }],
      }),
    ).toThrow(/takes no values/);
    expect(() =>
      buildMartRowsQuery(TABLE, {
        rows: 5,
        where: [{ column: "happened_at", operator: "inDateRange", values: ["2026-01-01"] }],
      }),
    ).toThrow(/requires 2 value/);
    expect(() =>
      buildMartRowsQuery(TABLE, { rows: 5, columns: ["order_id"], groupBy: ["action_type"] }),
    ).toThrow(/group_by or columns, not both/);
    expect(() => buildMartRowsQuery(TABLE, { rows: 5, count: true })).toThrow(
      /count requires group_by/,
    );
    expect(() =>
      buildMartRowsQuery(TABLE, {
        rows: 5,
        groupBy: ["action_type"],
        order: { column: "quantity" },
      }),
    ).toThrow(/order\.column must be one of the group_by columns/);
  });
});
