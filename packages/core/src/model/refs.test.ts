import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { appFile, listAppIds } from "../apps/files.ts";
import { membersOf, readModel } from "./model.ts";
import {
  allMembersOf,
  granularitiesOf,
  renameCubeInText,
  renameMemberInText,
  textUsesCube,
  textUsesMember,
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
  expect(textUsesCube(APP, { cube: "orders", members: [count] })).toBe(true);
  expect(textUsesCube(APP, { cube: "orders", members: [orderedAt] })).toBe(true);
  expect(textUsesCube(APP, { cube: "orders" })).toBe(true);
  expect(textUsesCube(APP, { cube: "orders", members: [{ name: "coun" }] })).toBe(false);
  expect(textUsesCube(APP, { cube: "orders", members: [] })).toBe(false);
  // The SQL reads a column no dataset it could read from has, so it names no cube's member.
  expect(textUsesCube(APP, { cube: "visits", members: [{ name: "sessions" }] })).toBe(false);
  expect(textUsesMember(APP, { cube: "visits", member: "sessions" })).toBe(false);
});

// A rename rewrites derived SQL too, so it tells apart any use that only the SQL shows.
test("every Acme app uses exactly the cubes and members a rename would change in it", async () => {
  const model = await readModel(ACME);
  const texts = await Promise.all(
    (await listAppIds(ACME)).map(async (id) => readFile(join(ACME, appFile(id)), "utf8")),
  );
  let used = 0;
  for (const text of texts) {
    for (const { cube } of model) {
      const target = { cube: cube.name, members: allMembersOf(model, cube) ?? membersOf(cube) };
      const uses = textUsesCube(text, target);
      expect(renameCubeInText(text, target, "another_cube") !== text).toBe(uses);
      used += uses ? 1 : 0;
      for (const member of uses ? target.members : []) {
        const one = {
          cube: cube.name,
          member: member.name,
          granularities: granularitiesOf(member),
        };
        expect(renameMemberInText(text, one, "another_member") !== text).toBe(
          textUsesMember(text, one),
        );
      }
    }
  }
  expect(used).toBeGreaterThan(texts.length);
});
