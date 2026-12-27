import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { appFile, listAppIds } from "../apps/files.ts";
import { allMembersOf, cubesByName, membersOf, readModel } from "./model.ts";
import {
  cubeRefs,
  granularitiesOf,
  memberRefs,
  renameInSql,
  renameInText,
  sqlUses,
  textUses,
} from "./refs.ts";

const ACME = resolve(import.meta.dirname, "../../../../fixtures/client");

const APP = `datasets:
  weekly:
    measures: [orders.count]
    timeDimensions: [{ dimension: orders.ordered_at, granularity: week }]
  rolled:
    source: derived
    sql: select orders_ordered_at_week, orders_count, visits_sessions from weekly
  again: { source: derived, sql: "select orders_count from rolled" }
`;

test("a cube's use is found by its members' full names, which derived SQL can't do without", () => {
  const count = { name: "count", type: "count" };
  const orderedAt = { name: "ordered_at", type: "time" };
  expect(textUses(APP, cubeRefs({ cube: "orders", members: [count] }))).toBe(true);
  expect(textUses(APP, cubeRefs({ cube: "orders", members: [orderedAt] }))).toBe(true);
  expect(textUses(APP, cubeRefs({ cube: "orders" }))).toBe(true);
  expect(textUses(APP, cubeRefs({ cube: "orders", members: [{ name: "coun" }] }))).toBe(false);
  expect(textUses(APP, cubeRefs({ cube: "orders", members: [] }))).toBe(false);
  // The SQL reads a column no dataset it could read from has, so it names no cube's member.
  expect(textUses(APP, cubeRefs({ cube: "visits", members: [{ name: "sessions" }] }))).toBe(false);
  expect(textUses(APP, memberRefs({ cube: "visits", member: "sessions" }))).toBe(false);
});

// A rename rewrites derived SQL too, so it tells apart any use that only the SQL shows.
test("every Acme app uses exactly the cubes and members a rename would change in it", async () => {
  const model = await readModel(ACME);
  const byName = cubesByName(model);
  const texts = await Promise.all(
    (await listAppIds(ACME)).map(async (id) => readFile(join(ACME, appFile(id)), "utf8")),
  );
  let used = 0;
  for (const text of texts) {
    for (const { cube } of model) {
      const target = { cube: cube.name, members: allMembersOf(byName, cube) ?? membersOf(cube) };
      const uses = textUses(text, cubeRefs(target));
      expect(renameInText(text, cubeRefs(target, "another_cube")) !== text).toBe(uses);
      used += uses ? 1 : 0;
      for (const member of uses ? target.members : []) {
        const one = {
          cube: cube.name,
          member: member.name,
          granularities: granularitiesOf(member),
        };
        expect(renameInText(text, memberRefs(one, "another_member")) !== text).toBe(
          textUses(text, memberRefs(one)),
        );
      }
    }
  }
  expect(used).toBeGreaterThan(texts.length);
});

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
