import { expect, it } from "bun:test";
import { CommandError } from "../errors.ts";
import { translatedJoinError } from "./join-error.ts";
import type { CubeQuery } from "./schema.ts";
import type { JoinReach } from "./view-reach.ts";

const reach: JoinReach = {
  cubes: new Set(["sales", "orders", "calendar"]),
  views: new Map(),
  canReach: (from, to) =>
    from === to || ((from === "sales" || from === "orders") && to === "calendar"),
  sharedDimensionCubes: (facts) =>
    [...facts].every((fact) => fact === "sales" || fact === "orders") ? ["calendar"] : [],
};

const meta = {
  cubes: [
    {
      name: "sales",
      meta: { date: "happened_at" },
      measures: [{ name: "sales.net_revenue" }],
      dimensions: [
        { name: "sales.happened_at", type: "time" },
        { name: "sales.sales_channel", type: "string" },
      ],
    },
    {
      name: "orders",
      meta: { date: "ordered_at" },
      measures: [{ name: "orders.count" }],
      dimensions: [{ name: "orders.ordered_at", type: "time" }],
    },
    {
      name: "calendar",
      meta: { date: "date" },
      measures: [],
      dimensions: [
        { name: "calendar.date", type: "time" },
        { name: "calendar.fiscal_quarter", type: "string" },
      ],
    },
  ],
};

/** The calendar with no date named in its meta, and other dates beside its day. */
const undated = {
  cubes: [
    ...meta.cubes.slice(0, 2),
    {
      name: "calendar",
      measures: [],
      dimensions: [
        { name: "calendar.day", type: "time" },
        { name: "calendar.same_date_last_year", type: "time" },
        { name: "calendar.same_weekday_last_year", type: "time" },
      ],
    },
  ],
};

const byDate: Partial<CubeQuery> = {
  timeDimensions: [{ dimension: "sales.happened_at", granularity: "day" }],
};

it.each<[string, Partial<CubeQuery>, typeof meta | typeof undated, string]>([
  [
    "the shared date dimension for one cube's date",
    byDate,
    meta,
    "Can't group orders.count by sales.happened_at: sales.happened_at comes from sales, which orders doesn't join. Split or filter it by a shared date dimension instead: calendar.date.",
  ],
  [
    "the shared dimension cube for a field that isn't a date",
    { dimensions: ["sales.sales_channel"] },
    meta,
    "Can't group orders.count by sales.sales_channel: sales.sales_channel comes from sales, which orders doesn't join. Split or filter it by a shared dimension cube every fact joins (calendar) instead.",
  ],
  [
    "calendar.day alone when the calendar has no meta.date",
    byDate,
    undated,
    "Can't group orders.count by sales.happened_at: sales.happened_at comes from sales, which orders doesn't join. Split or filter it by a shared date dimension instead: calendar.day.",
  ],
])("a join error names %s", async (_what, split, visible, message) => {
  const error = await translatedJoinError(
    new CommandError("upstream", "Can't find join path to join 'sales', 'orders'"),
    {
      query: { measures: ["sales.net_revenue", "orders.count"], ...split },
      readJoinReach: async () => Promise.resolve(reach),
    },
    visible,
  );
  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({ code: "invalid_input", message });
});
