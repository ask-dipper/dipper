import { expect, test } from "bun:test";
import { calculationsOf } from "./calculation.ts";

test("says how each measure is worked out, with its filters and window", () => {
  const model = [
    {
      name: "orders",
      measures: [
        { name: "count", type: "count" },
        {
          name: "paid_value",
          type: "sum",
          sql: " order_value ",
          filters: [{ sql: "{CUBE}.paid" }],
          rolling_window: { trailing: "7 day" },
        },
        { name: "untyped", sql: "x" },
      ],
    },
  ];
  const calculations = calculationsOf(model);
  expect(calculations.get("orders.count")).toEqual({ aggregation: "count" });
  expect(calculations.get("orders.paid_value")).toEqual({
    aggregation: "sum",
    sql: "order_value",
    filters: ["{CUBE}.paid"],
    rollingWindow: "trailing 7 day",
  });
  expect(calculations.has("orders.untyped")).toBe(false);
});

test("leaves out a rolling window it can't read", () => {
  const model = [
    {
      name: "orders",
      measures: [{ name: "weekly", type: "sum", sql: "v", rolling_window: { trailing: 7 } }],
    },
  ];
  expect(calculationsOf(model).get("orders.weekly")).toEqual({ aggregation: "sum", sql: "v" });
});
