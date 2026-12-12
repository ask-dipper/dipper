import { expect, test } from "bun:test";
import { joinsOf } from "./joins.ts";

test("reads Cube's older names for a relationship, and leaves out what it can't read", () => {
  const model = [
    {
      name: "sales",
      joins: [
        { name: "products", relationship: "belongs_to" },
        { name: "customers", relationship: "hasMany" },
        { name: "stores", relationship: "sideways" },
      ],
    },
  ];
  const joins = joinsOf(model, new Set(["sales", "products", "customers", "stores"]));
  expect(joins.get("sales")).toEqual([
    { cube: "products", relationship: "many_to_one" },
    { cube: "customers", relationship: "one_to_many" },
  ]);
});

test("never names a cube the person can't query", () => {
  const model = [{ name: "sales", joins: [{ name: "costs", relationship: "many_to_one" }] }];
  expect(joinsOf(model, new Set(["sales"])).get("sales")).toEqual([]);
});
