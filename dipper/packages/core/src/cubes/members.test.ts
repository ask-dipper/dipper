import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { keyColumnsOf, membersOf } from "./members.ts";

const column = (name: string, key = false) => ({ name, unique: key, notNull: key });
const mart = {
  name: "fct_orders",
  file: "dbt/models/orders.yml",
  layer: "mart" as const,
  columns: [column("order_id", true), column("placed"), column("status")],
};
const time = (name: string) => ({ title: name, name, column: "placed", type: "time" as const });
const status = { title: "Status", column: "status", type: "string" as const };

it("refuses two spellings of the same unquoted primary key column", () => {
  const described = { ...mart, columns: [column("status"), column("STATUS")] };
  expect(() => keyColumnsOf(described, ["status", "STATUS"])).toThrow(/names STATUS twice/);
});

const dateFor = async (date: string, ...dimensions: (typeof status | ReturnType<typeof time>)[]) =>
  (
    await membersOf(mart, {
      name: "orders",
      draft: {
        mart: "fct_orders",
        title: "Orders",
        description: "Orders.",
        date,
        dimensions,
        metrics: [],
        groups: ["everyone"],
      },
      flagged: new Set(),
      zone: { timezone: "America/New_York" },
    })
  ).date;

it("finds the cube's date by a time dimension's name, or by the one column it reads", async () => {
  expect(await dateFor("placed", time("placed"), time("ordered_at"))).toBe("placed");
  expect(await dateFor("placed", time("ordered_at"), status)).toBe("ordered_at");
});

it.each([
  ["placed", [time("ordered_at"), time("sold_at")], /More than one time dimension reads placed/],
  ["status", [status, time("ordered_at")], /must be a time dimension by that name/],
  // A dimension by the date's exact name wins over a time dimension that reads such a column.
  ["placed", [{ ...status, name: "placed" }, time("ordered_at")], /must be a time dimension/],
  ["missing", [time("ordered_at")], /must be a time dimension by that name/],
])(
  "refuses the date %s when no single time dimension is meant",
  async (date, dimensions, message) => {
    expect((await rejectionOf(dateFor(date, ...dimensions))).message).toMatch(message);
  },
);
