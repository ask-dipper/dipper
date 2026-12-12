// Unit tests for the unified cube member reference matcher (model/refs.ts).
import { describe, expect, it } from "bun:test";
import type { ModelMember } from "./model.ts";
import {
  granularitiesOf,
  renameCubeInSql,
  renameCubeInText,
  renameMemberInSql,
  renameMemberInText,
  sqlUsesCube,
  sqlUsesMember,
  textUsesCube,
  textUsesMember,
  usesMemberInModelSql,
} from "./refs.ts";

const HAPPENED_AT: ModelMember = {
  name: "happened_at",
  type: "time",
  granularities: [{ name: "week_sunday" }, { name: "fiscal_quarter" }],
};

const NET_REVENUE: ModelMember = { name: "net_revenue", type: "sum" };
const PRODUCT: ModelMember = { name: "product", type: "string" };
const SALES_MEMBERS: readonly ModelMember[] = [HAPPENED_AT, NET_REVENUE, PRODUCT];

describe("dotted names and granularity keys", () => {
  it("matches and rewrites full names and granularity keys without touching longer names", () => {
    const target = {
      cube: "sales",
      member: "happened_at",
      granularities: granularitiesOf(HAPPENED_AT),
    };
    const yaml = `
labels:
  sales.happened_at: Date
  sales.happened_at.week: Week
  sales.happened_at.week_sunday: Sunday week
  sales.happened_at.fiscal_quarter: FQ
  sales.happened_at_utc: UTC
  resales.happened_at.week: Other
  sales.happened_at.unknown_suffix: Ignored
`;
    expect(textUsesMember(yaml, target)).toBe(true);
    const renamed = renameMemberInText(yaml, target, "sold_at");
    expect(renamed).toContain("sales.sold_at: Date");
    expect(renamed).toContain("sales.sold_at.week: Week");
    expect(renamed).toContain("sales.sold_at.week_sunday: Sunday week");
    expect(renamed).toContain("sales.sold_at.fiscal_quarter: FQ");
    expect(renamed).toContain("sales.happened_at_utc: UTC");
    expect(renamed).toContain("resales.happened_at.week: Other");
    expect(renamed).toContain("sales.happened_at.unknown_suffix: Ignored");
  });

  it("does not treat granularity suffixes as belonging to non-time members", () => {
    const target = {
      cube: "sales",
      member: "net_revenue",
      granularities: granularitiesOf(NET_REVENUE),
    };
    expect(textUsesMember("sales.net_revenue.week", target)).toBe(false);
    expect(sqlUsesMember("SELECT sales_net_revenue_day FROM t", target)).toBe(false);
    expect(
      renameMemberInSql("SELECT sales_net_revenue, sales_net_revenue_day FROM t", target, "rev"),
    ).toBe("SELECT sales_rev, sales_net_revenue_day FROM t");
  });

  it("renames a cube across full names and granularity keys", () => {
    const target = { cube: "sales", members: SALES_MEMBERS };
    const text = "sales.net_revenue, sales.happened_at.week, resales.net_revenue, sales.other";
    expect(textUsesCube(text, target)).toBe(true);
    expect(renameCubeInText(text, target, "orders")).toBe(
      "orders.net_revenue, orders.happened_at.week, resales.net_revenue, sales.other",
    );
  });
});

describe("model SQL references ({short}, CUBE.short, full name)", () => {
  const target = { cube: "orders", member: "revenue", granularities: [] };

  it("matches full name in any cube, and {short} or CUBE.short only in the same cube", () => {
    expect(usesMemberInModelSql("{orders.revenue} / 2", target, false)).toBe(true);
    expect(usesMemberInModelSql("{revenue} - {cost}", target, true)).toBe(true);
    expect(usesMemberInModelSql("{CUBE.revenue} - {CUBE.cost}", target, true)).toBe(true);
    expect(usesMemberInModelSql("CUBE.revenue / 100", target, true)).toBe(true);

    expect(usesMemberInModelSql("{revenue}", target, false)).toBe(false);
    expect(usesMemberInModelSql("{CUBE.revenue}", target, false)).toBe(false);
    expect(usesMemberInModelSql("{CUBE}.revenue", target, true)).toBe(false);
    expect(usesMemberInModelSql("{CUBE.revenue_net}", target, true)).toBe(false);
    expect(usesMemberInModelSql("{revenue_net}", target, true)).toBe(false);
  });
});

describe("flat derived-SQL column references", () => {
  const cubeTarget = { cube: "sales", members: SALES_MEMBERS };
  const dateTarget = {
    cube: "sales",
    member: "happened_at",
    granularities: granularitiesOf(HAPPENED_AT),
  };

  it("rewrites flat columns in derived YAML SQL while ignoring strings, comments, prose, and dataset names", () => {
    const app = `id: products
title: Products
description: Mentions sales_net_revenue in prose only.
datasets:
  sales_product:
    measures: [sales.net_revenue]
    timeDimension: { dimension: sales.happened_at, granularity: week }
  summary:
    source: derived
    sql: |
      -- sales_net_revenue in comment
      SELECT 'sales_net_revenue' AS label,
      sales_happened_at_week,
      "sales_net_revenue",
      SALES_NET_REVENUE
      FROM sales_product
      GROUP BY sales_happened_at_week
`;
    const renamed = renameCubeInText(app, cubeTarget, "orders");
    // Prose and dataset key / FROM table name stay untouched.
    expect(renamed).toContain("description: Mentions sales_net_revenue in prose only.");
    expect(renamed).toContain("  sales_product:");
    expect(renamed).toContain("FROM sales_product");
    // SQL comment and string literal stay untouched.
    expect(renamed).toContain("-- sales_net_revenue in comment");
    expect(renamed).toContain("'sales_net_revenue' AS label");
    // Flat SQL columns (unquoted, double-quoted, uppercase) and dotted measure are rewritten.
    expect(renamed).toContain("measures: [orders.net_revenue]");
    expect(renamed).toContain("orders_happened_at_week,");
    expect(renamed).toContain('"orders_net_revenue",');
    expect(renamed).toContain("orders_net_revenue\n");
    expect(renamed).toContain("GROUP BY orders_happened_at_week");
  });

  it("handles plain, double-quoted, and single-quoted YAML sql scalars", () => {
    const base = `datasets:\n  base:\n    timeDimension: { dimension: sales.happened_at, granularity: week }\n  a:\n    source: derived\n`;
    const plain = `${base}    sql: SELECT sales_happened_at_week FROM base\n`;
    expect(renameMemberInText(plain, dateTarget, "sold_at")).toBe(
      `${base.replace("sales.happened_at", "sales.sold_at")}    sql: SELECT sales_sold_at_week FROM base\n`,
    );

    const doubleQuoted = `${base}    sql: "SELECT sales_happened_at_week FROM base"\n`;
    expect(renameMemberInText(doubleQuoted, dateTarget, "sold_at")).toBe(
      `${base.replace("sales.happened_at", "sales.sold_at")}    sql: "SELECT sales_sold_at_week FROM base"\n`,
    );

    const singleQuoted = `${base}    sql: 'SELECT ''sales_happened_at_week'', sales_happened_at_week FROM base'\n`;
    expect(renameMemberInText(singleQuoted, dateTarget, "sold_at")).toBe(
      `${base.replace("sales.happened_at", "sales.sold_at")}    sql: 'SELECT ''sales_happened_at_week'', sales_sold_at_week FROM base'\n`,
    );
  });

  it("disambiguates colliding flat column names using upstream source datasets", () => {
    // sales.net_revenue and sales_net.revenue both flatten to sales_net_revenue.
    const unrelatedApp = `id: unrelated
title: Unrelated
datasets:
  base_net:
    measures: [sales_net.revenue]
  derived_net:
    source: derived
    sql: >-
      SELECT sales_net_revenue FROM base_net
`;
    expect(textUsesCube(unrelatedApp, cubeTarget)).toBe(false);
    expect(renameCubeInText(unrelatedApp, cubeTarget, "orders")).toBe(unrelatedApp);

    // An app with both cubes only rewrites the derived dataset reading from sales.
    const mixedApp = `id: mixed
title: Mixed
datasets:
  base_sales:
    measures: [sales.net_revenue]
  base_net:
    measures: [sales_net.revenue]
  derived_sales:
    source: derived
    sql: SELECT sales_net_revenue FROM base_sales
  derived_net:
    source: derived
    sql: SELECT sales_net_revenue FROM base_net
`;
    const renamed = renameCubeInText(mixedApp, cubeTarget, "orders");
    expect(renamed).toContain("sql: SELECT orders_net_revenue FROM base_sales");
    expect(renamed).toContain("sql: SELECT sales_net_revenue FROM base_net");
  });

  it("matches and rewrites plain DuckDB SQL for alerts and draft ops", () => {
    const sql = "SELECT sales_happened_at_week, sales_net_revenue > 100 AS triggered FROM result";
    expect(sqlUsesCube(sql, cubeTarget)).toBe(true);
    expect(sqlUsesMember(sql, dateTarget)).toBe(true);
    expect(renameCubeInSql(sql, cubeTarget, "orders")).toBe(
      "SELECT orders_happened_at_week, orders_net_revenue > 100 AS triggered FROM result",
    );
    expect(renameMemberInSql(sql, dateTarget, "sold_at")).toBe(
      "SELECT sales_sold_at_week, sales_net_revenue > 100 AS triggered FROM result",
    );
    // When source query only reads sales_net.revenue, sales_net_revenue is untouched.
    expect(
      renameCubeInSql(
        "SELECT sales_net_revenue > 0 AS triggered FROM result",
        cubeTarget,
        "orders",
        {
          source: '{"measures":["sales_net.revenue"]}',
        },
      ),
    ).toBe("SELECT sales_net_revenue > 0 AS triggered FROM result");
  });

  it("keeps a member's first letter when the cube's members aren't known", () => {
    // A cube that extends one Dipper can't read has no member list (allMembersOf).
    const unknown = { cube: "sales" };
    expect(renameCubeInSql("SELECT sales.sales_count FROM sales", unknown, "orders")).toBe(
      "SELECT orders.sales_count FROM sales",
    );
    expect(renameCubeInText("measures: [sales.net_revenue]", unknown, "orders")).toBe(
      "measures: [orders.net_revenue]",
    );
  });
});
