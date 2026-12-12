import { describe, expect, it } from "bun:test";
import { scatterOverlays } from "./scatter-overlays.ts";
import type { ScatterData } from "./scatter.ts";

const orders = { name: "orders.count", title: "Orders", type: "number" as const };
const revenue = {
  name: "orders.net_revenue",
  title: "Net Revenue",
  type: "number" as const,
  format: "currency",
};

/** Four points in two groups: orders 10, 20, 30, 60 against revenue $100, $300, $200, $800. */
const data: ScatterData = {
  x: { column: orders },
  y: { column: revenue },
  groups: [
    { key: "g0", label: "Online", color: "var(--chart-1)" },
    { key: "g1", label: "Wholesale", color: "var(--chart-2)" },
  ],
  rows: [
    { date: new Date(10e7), label: "Throw", x: 10, g0: 100 },
    { date: new Date(20e7), label: "Quilt", x: 20, g1: 300 },
    { date: new Date(30e7), label: "Sham", x: 30, g0: 200 },
    { date: new Date(60e7), label: "Duvet", x: 60, g1: 800 },
  ],
};

const NEUTRAL = "var(--theme-neutral)";

describe("scatterOverlays", () => {
  it("draws nothing over a plot that sets nothing", () => {
    expect(scatterOverlays({}, data, false)).toEqual({ x: [], y: [] });
  });

  it("draws each axis's preset values in that axis's own format", () => {
    const { x, y } = scatterOverlays(
      {
        reference_lines: {
          x: [{ value: 40, label: "Busy day" }],
          y: [{ value: 500, label: "Target", color: "good" }, { value: 50 }],
        },
      },
      data,
      false,
    );
    expect(x).toEqual([
      { key: "x0", value: 40, text: "Busy day 40", hint: "Busy day 40", color: NEUTRAL },
    ]);
    expect(y).toEqual([
      {
        key: "y0",
        value: 500,
        text: "Target $500",
        hint: "Target $500",
        color: "var(--theme-good)",
      },
      { key: "y1", value: 50, text: "$50.00", hint: "$50.00", color: NEUTRAL },
    ]);
  });

  it("works out an average and a median of every point, whatever its group", () => {
    const { x, y } = scatterOverlays(
      {
        reference_lines: {
          x: [{ how: "median" }],
          y: [{ how: "average", label: "Typical" }, { how: "median" }],
        },
      },
      data,
      false,
    );
    expect(x).toEqual([
      { key: "x0", value: 25, text: "Median 25", hint: "Median of Orders: 25", color: NEUTRAL },
    ]);
    expect(y).toEqual([
      {
        key: "y0",
        value: 350,
        text: "Typical $350",
        hint: "Average of Net Revenue: $350",
        color: NEUTRAL,
      },
      {
        key: "y1",
        value: 250,
        text: "Median $250",
        hint: "Median of Net Revenue: $250",
        color: NEUTRAL,
      },
    ]);
  });

  it("writes a line in the format the plot sets for its axis", () => {
    const whole = { ...data, y: { column: revenue, format: { decimals: 0 } } };
    const { y } = scatterOverlays({ reference_lines: { y: [{ value: 500 }] } }, whole, false);
    expect(y.map((mark) => mark.text)).toEqual(["$500"]);
  });

  it("draws the trendline through all the points, and names it", () => {
    const { trend, note } = scatterOverlays({ trendline: { how: "linear" } }, data, false);
    expect(note).toBeUndefined();
    expect(trend?.name).toBe("Linear trend");
    expect(trend?.points.map((point) => point.x)).toEqual([10, 60]);
    const moving = scatterOverlays(
      { trendline: { how: "moving_average", window: 2 } },
      data,
      false,
    );
    expect(moving.trend).toEqual({
      name: "Moving average",
      points: [
        { x: 15, y: 200 },
        { x: 25, y: 250 },
        { x: 45, y: 500 },
      ],
    });
  });

  it("says why instead, when the points have no such trendline", () => {
    const negative = {
      ...data,
      rows: [...data.rows, { date: new Date(70e7), label: "Refund", x: 70, g0: -50 }],
    };
    expect(scatterOverlays({ trendline: { how: "exponential" } }, negative, false)).toEqual({
      x: [],
      y: [],
      note: "An exponential trendline needs every y above zero.",
    });
  });

  it("draws only preset values when rows are missing past the row limit", () => {
    expect(
      scatterOverlays(
        {
          reference_lines: { x: [{ how: "average" }], y: [{ value: 500 }, { how: "median" }] },
          trendline: { how: "linear" },
        },
        data,
        true,
      ),
    ).toEqual({
      x: [],
      y: [{ key: "y0", value: 500, text: "$500", hint: "$500", color: NEUTRAL }],
    });
  });
});
