import { expect, test } from "bun:test";
import { cubeRefs, memberRefs, renameInSql, renameInText, sqlUses, textUses } from "./refs.ts";

const app = (total: string, revenue: string, day: string): string => `datasets:
  sales:
    source: cube
    measures: [${total}, orders.total_tax]
    timeDimensions: [${day}.week]
  other:
    source: cube
    measures: [visits.count]
  mix:
    source: derived
    sql: SELECT "${revenue}", 'orders_total' AS orders_total_tax FROM sales
  untouched:
    source: derived
    sql: SELECT orders_total FROM other
`;

const before = app("orders.total", "orders_total", "orders.day");
const members = [{ name: "total" }, { name: "day", type: "time" }];

test.each([
  ["a member", memberRefs({ cube: "orders", member: "total" }, "net"), "orders.net", "orders_net"],
  [
    "a cube",
    cubeRefs({ cube: "orders", members }, "sales_orders"),
    undefined,
    "sales_orders_total",
  ],
] as const)("renames %s in an app's queries and the SQL built on them", (_, refs, dotted, flat) => {
  const after = app(
    dotted ?? "sales_orders.total",
    flat,
    dotted ? "orders.day" : "sales_orders.day",
  );
  expect(renameInText(before, refs)).toBe(after);
  expect([textUses(before, refs), textUses(after, refs)]).toEqual([true, false]);
  // An alert's SQL counts only when its query names the member.
  const sql = "SELECT orders_total FROM result -- orders_total";
  expect(renameInSql(sql, refs, { source: "orders.total" })).toBe(
    `SELECT ${flat} FROM result -- orders_total`,
  );
  expect(sqlUses(sql, refs, { source: "visits.count" })).toBe(false);
});
