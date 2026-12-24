import { expect, test } from "bun:test";
import type { Located, ModelCube } from "./model.ts";
import { EVERYONE } from "./policy.ts";
import { cubesByMart, cubesOn, peersAround } from "./reads.ts";
import { peersFlag, peersShow } from "./visibility.ts";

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

/** A cube that looks up dim_addresses, and flags and hides ship_phone. */
function shipping(mart: string, picks: { column: string; as: string }[][]): Located {
  return file({
    name: "orders",
    sql: "select 1",
    meta: {
      mart,
      table: `marts.${mart}`,
      lookups: picks.map((columns, index) => ({
        mart: "dim_addresses",
        alias: `address_${String(index)}`,
        table: "marts.dim_addresses",
        on: [],
        columns,
      })),
    },
    dimensions: [{ name: "ship_phone", sql: "ship_phone", type: "string", meta: { pii: true } }],
    access_policy: [{ group: EVERYONE, member_level: { includes: "*", excludes: ["ship_phone"] } }],
  });
}

const BILL = { column: "phone", as: "bill_phone" };
const SHIP = { column: "phone", as: "ship_phone" };

test.each([
  ["in its first lookup of the mart", "fct_orders", [[SHIP], [BILL]]],
  ["in its second lookup of the mart", "fct_orders", [[{ column: "city", as: "city" }], [SHIP]]],
  ["after another name in one lookup", "fct_orders", [[BILL, SHIP]]],
  ["in a lookup of its own mart", "dim_addresses", [[SHIP]]],
])("a peer that hides a column %s hides it here", (_where, mart, picks) => {
  const addresses = file({ name: "addresses", sql_table: "marts.dim_addresses" });
  const peers = peersAround([addresses, shipping(mart, picks)], addresses.cube);
  expect(peersFlag(peers, "phone")).toBe(true);
  expect(peersShow(peers, EVERYONE, "phone")).toBe(false);
  // A column the peer hides nowhere stays as it was.
  expect(peersFlag(peers, "street")).toBe(false);
  expect(peersShow(peers, EVERYONE, "street")).toBe(true);
});
