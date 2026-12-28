import { expect, test } from "bun:test";
import type { Located, ModelCube } from "./model.ts";
import { cubesByMart, cubesOn } from "./reads.ts";

function file(cube: ModelCube): Located {
  return { cube, text: "", file: `${cube.name}.yml` };
}

test("the model list and lineage keep the order and spelling of every cube's mart references", () => {
  const model = [
    file({ name: "store", sql_table: "lake.marts.FCT_orders" }),
    file({ name: "sales", sql: "select 1", meta: { mart: "fct_orders" } }),
    file({
      name: "joined",
      sql: "select * from orders left join fct_orders using (id)",
      meta: {
        mart: "orders",
        table: "marts.orders",
        lookups: [
          { mart: "fct_orders", table: "marts.fct_orders", on: [], columns: [] },
          { mart: "Markets", table: "marts.markets", on: [], columns: [] },
        ],
      },
    }),
    file({ name: "near", sql: "xorders orders_1 prefix_fct_orders orders9" }),
    file({
      name: "regions",
      sql: `SELECT 'Å東京' AS region, ${"('West', 13), ".repeat(7000)} "FCT_ORDERS", 🗺orders.Key`,
    }),
  ];
  const marts = ["orders", "fct_orders", "FCT_ORDERS", "Markets", "markets", "key", "orders"];
  const index = cubesByMart(model, marts);
  const names = (mart: string) => index.get(mart)?.map(({ name }) => name) ?? [];
  expect(names("orders")).toEqual(["joined", "regions"]);
  expect(names("fct_orders")).toEqual(["store", "sales", "joined", "regions"]);
  expect(names("FCT_ORDERS")).toEqual(["store", "joined", "regions"]);
  expect(names("Markets")).toEqual(["joined"]);
  expect(names("markets")).toEqual([]);
  expect(names("key")).toEqual(["regions"]);
  for (const mart of marts) {
    expect(index.get(mart) ?? []).toEqual(cubesOn(model, mart));
  }
});

test("large SQL matches whole words even with shared prefixes or punctuation in names", () => {
  const sql = `${"('west', 42), ".repeat(6000)} _tax re revenue2 orders_1 99.ÅKey 東京orders`;
  const model = [file({ name: "wide", sql })];
  const words = ["re", "r", "rev", "revenue", "revenue2", "orders", "order", "orders_1", "orders_"];
  const names = [
    ...words,
    "1",
    "KEY",
    "99",
    "_tax",
    "w*",
    "w.st",
    ".*",
    "x|west",
    "[",
    "(?",
    ".west",
  ];
  const matches = (marts: string[]) =>
    [...cubesByMart(model, marts)].flatMap(([name, readers]) => (readers.length ? [name] : []));
  const found = ["re", "revenue2", "orders", "orders_1", "KEY", "99", "_tax"];
  expect(matches(names)).toEqual(found);
  expect(matches(["[", "|", "w.st", ".*"])).toEqual([]);
  expect(matches([...names, ""])).toEqual([...found, ""]);
  const many = Array.from({ length: 1000 }, (_, i) => `${String(i)}_daily`);
  expect(matches([...many, ...names])).toEqual(found);
});

test("a cube's SQL is looked through again only for names not asked for before", () => {
  // A frozen cube's SQL never changes. Here it does, which shows when it is read again.
  let sql = "select * from marts.Orders";
  const cube: ModelCube = Object.freeze({
    name: "sales",
    get sql() {
      return sql;
    },
  });
  const using = (...marts: string[]) =>
    marts.filter((mart) => cubesByMart([file(cube)], marts).get(mart)?.length === 1);
  expect(using("orders", "visits")).toEqual(["orders"]);
  sql = "select * from marts.visits join marts.refunds using (id)";
  // The same names in another order, fewer of them, and another spelling are all known.
  expect(using("visits", "orders")).toEqual(["orders"]);
  expect(using("visits")).toEqual([]);
  expect(using("ORDERS")).toEqual(["ORDERS"]);
  expect(using("orders", "refunds")).toEqual(["refunds"]);
  expect(using("orders", "visits", "refunds")).toEqual(["visits", "refunds"]);
});

test("a cube that can still change is looked through every time", () => {
  const cube: ModelCube = { name: "sales", sql: "select * from orders" };
  expect(cubesOn([file(cube)], "orders")).toEqual([cube]);
  cube.sql = "select * from refunds";
  expect(cubesOn([file(cube)], "orders")).toEqual([]);
});
