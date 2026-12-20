import { describe, expect, it } from "bun:test";
import { CommandError } from "../errors.ts";
import { translatedJoinError } from "./join-error.ts";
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

describe("translatedJoinError", () => {
  it("names the shared date dimension when mixing metrics on one cube's date", async () => {
    const error = await translatedJoinError(
      new CommandError("upstream", "Can't find join path to join 'sales', 'orders'"),
      {
        query: {
          measures: ["sales.net_revenue", "orders.count"],
          timeDimensions: [{ dimension: "sales.happened_at", granularity: "day" }],
        },
        readJoinReach: async () => Promise.resolve(reach),
      },
      meta,
    );
    expect(error).toBeInstanceOf(CommandError);
    expect(error).toMatchObject({
      code: "invalid_input",
      message:
        "Can't group orders.count by sales.happened_at: sales.happened_at comes from sales, which orders doesn't join. Split or filter it by a shared date dimension instead: calendar.date.",
    });
  });

  it("still names the shared dimension cube for a non-date field", async () => {
    const error = await translatedJoinError(
      new CommandError("upstream", "Can't find join path to join 'sales', 'orders'"),
      {
        query: {
          measures: ["sales.net_revenue", "orders.count"],
          dimensions: ["sales.sales_channel"],
        },
        readJoinReach: async () => Promise.resolve(reach),
      },
      meta,
    );
    expect(error).toBeInstanceOf(CommandError);
    expect(error).toMatchObject({
      code: "invalid_input",
      message:
        "Can't group orders.count by sales.sales_channel: sales.sales_channel comes from sales, which orders doesn't join. Split or filter it by a shared dimension cube every fact joins (calendar) instead.",
    });
  });

  it("narrows calendar suggestions to calendar.day when calendar lacks meta.date", async () => {
    const calendarMeta = {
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
    const error = await translatedJoinError(
      new CommandError("upstream", "Can't find join path to join 'sales', 'orders'"),
      {
        query: {
          measures: ["sales.net_revenue", "orders.count"],
          timeDimensions: [{ dimension: "sales.happened_at", granularity: "day" }],
        },
        readJoinReach: async () => Promise.resolve(reach),
      },
      calendarMeta,
    );
    expect(error).toMatchObject({
      code: "invalid_input",
      message:
        "Can't group orders.count by sales.happened_at: sales.happened_at comes from sales, which orders doesn't join. Split or filter it by a shared date dimension instead: calendar.day.",
    });
  });
});
