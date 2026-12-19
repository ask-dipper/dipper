import { describe, expect, it } from "bun:test";
import { painter, type Painted } from "./table-paint.ts";

const name = { name: "product", title: "Product", type: "string" as const };
const revenue = { name: "revenue", title: "Revenue", type: "number" as const };
const rate = { name: "rate", title: "Return rate", type: "number" as const };
const cost = { ...rate, name: "cost", better: "lower" as const };
const columns = [name, revenue, rate, cost];

const row = (revenueValue: number | null, rateValue = 0, costValue = 0) => ({
  product: "p",
  revenue: revenueValue,
  rate: rateValue,
  cost: costValue,
});

/** The paint of one of the rows' cells. */
function paints(
  rows: ReturnType<typeof row>[],
  cells: Painted["cells"],
  highlight?: Painted["highlight"],
) {
  const paint = painter(columns, rows, { cells, highlight });
  return (index: number, column: (typeof columns)[number]) => {
    const at = rows[index];
    if (at === undefined) {
      throw new Error("No such row.");
    }
    return paint(at, column);
  };
}

const VARIABLE = { series: "--chart-1", good: "--theme-good", bad: "--theme-bad" } as const;

const shade = (color: keyof typeof VARIABLE, percent: number): string =>
  `color-mix(in oklab, var(${VARIABLE[color]}) ${String(percent)}%, transparent)`;

describe("painter", () => {
  it("paints nothing without cells, for text, and for an empty cell", () => {
    const rows = [row(10), row(null)];
    expect(paints(rows, undefined)(0, revenue)).toEqual({});
    const paint = paints(rows, { revenue: { show: "bar" }, product: { show: "bar" } });
    expect(paint(1, revenue)).toEqual({});
    expect(paint(0, name)).toEqual({});
    expect(paint(0, rate)).toEqual({});
  });

  it("draws a bar from zero, as long as the value is large among every row", () => {
    const rows = [row(50), row(200), row(0)];
    const paint = paints(rows, { revenue: { show: "bar" } });
    expect(paint(0, revenue).bar).toEqual({
      left: 0,
      width: 25,
      zero: 0,
      side: "positive",
      zeroAxis: false,
      color: "series",
    });
    expect(paint(1, revenue).bar).toEqual({
      left: 0,
      width: 100,
      zero: 0,
      side: "positive",
      zeroAxis: false,
      color: "series",
    });
    expect(paint(2, revenue).bar).toEqual({
      left: 0,
      width: 0,
      zero: 0,
      side: "zero",
      zeroAxis: false,
      color: "series",
    });
  });

  it("runs a negative bar the other way from the same zero, in the bad color", () => {
    const rows = [row(-50), row(150), row(0)];
    const paint = paints(rows, { revenue: { show: "bar" }, cost: { show: "bar" } });
    expect(paint(0, revenue).bar).toEqual({
      left: 0,
      width: 25,
      zero: 25,
      side: "negative",
      zeroAxis: true,
      color: "bad",
    });
    expect(paint(1, revenue).bar).toEqual({
      left: 25,
      width: 75,
      zero: 25,
      side: "positive",
      zeroAxis: true,
      color: "series",
    });
    expect(paint(2, revenue).bar).toEqual({
      left: 25,
      width: 0,
      zero: 25,
      side: "zero",
      zeroAxis: true,
      color: "series",
    });
    // Below zero is the good side of a measure that is better lower; above zero stays blue.
    const costs = [row(0, 0, -5), row(0, 0, 5)];
    expect(paints(costs, { cost: { show: "bar" } })(0, cost).bar?.color).toBe("good");
    expect(paints(costs, { cost: { show: "bar" } })(1, cost).bar?.color).toBe("series");
  });

  it("anchors an all-negative column's zero axis on the right edge", () => {
    const rows = [row(-100), row(-25), row(0)];
    const paint = paints(rows, { revenue: { show: "bar" } });
    expect(paint(1, revenue).bar).toEqual({
      left: 75,
      width: 25,
      zero: 100,
      side: "negative",
      zeroAxis: true,
      color: "bad",
    });
  });

  it("shades a sequential heat from the column's smallest value to its largest", () => {
    const rows = [row(100), row(200), row(300)];
    const paint = paints(rows, { revenue: { heat: "sequential" } });
    expect(paint(0, revenue).shade).toBeUndefined();
    expect(paint(1, revenue).shade).toBe(shade("series", 23));
    expect(paint(2, revenue).shade).toBe(shade("series", 45));
  });

  it("fixes an end of the scale, and shades values past it as the end", () => {
    const rows = [row(50), row(400)];
    const paint = paints(rows, { revenue: { heat: "sequential", min: 0, max: 100 } });
    expect(paint(0, revenue).shade).toBe(shade("series", 23));
    expect(paint(1, revenue).shade).toBe(shade("series", 45));
  });

  it("shades a diverging heat away from its center, equally for equal distances", () => {
    const rows = [row(0, 2), row(0, 8), row(0, 11), row(0, 20)];
    const paint = paints(rows, { rate: { heat: "diverging", center: 8 } });
    expect(paint(0, rate).shade).toBe(shade("bad", 23));
    expect(paint(1, rate).shade).toBeUndefined();
    expect(paint(2, rate).shade).toBe(shade("good", 11));
    expect(paint(3, rate).shade).toBe(shade("good", 45));
  });

  it("puts the good color below the center of a measure that is better lower", () => {
    const rows = [row(0, 0, -10), row(0, 0, 10)];
    const paint = paints(rows, { cost: { heat: "diverging" } });
    expect(paint(0, cost).shade).toBe(shade("good", 45));
    expect(paint(1, cost).shade).toBe(shade("bad", 45));
  });

  it("shares one scale between the columns that name it", () => {
    const rows = [row(100, 400), row(200, 0)];
    const cells = {
      revenue: { heat: "sequential", scale: "s" },
      rate: { heat: "sequential", scale: "s" },
    } as const;
    const paint = paints(rows, cells);
    expect(paint(0, revenue).shade).toBe(shade("series", 11));
    expect(paint(0, rate).shade).toBe(shade("series", 45));
    expect(paint(1, rate).shade).toBeUndefined();
  });

  it("shades a column whose values are all the same halfway", () => {
    const rows = [row(7), row(7)];
    const paint = paints(rows, { revenue: { heat: "sequential" } });
    expect(paint(0, revenue).shade).toBe(shade("series", 23));
  });

  describe("highlights", () => {
    const rows = [row(10, 5), row(300, 50)];
    const big = { when: { field: "revenue", op: "gt", value: 100 } } as const;

    it("colors every cell of a row that meets the condition, in the theme's pale shade", () => {
      const paint = paints(rows, undefined, [{ ...big, color: "good" }]);
      expect(paint(1, name).shade).toBe("var(--theme-good-bg)");
      expect(paint(1, rate).shade).toBe("var(--theme-good-bg)");
      expect(paint(0, name)).toEqual({});
    });

    it("colors only the cell a rule names", () => {
      const paint = paints(rows, undefined, [{ ...big, cell: "product", color: "accent" }]);
      expect(paint(1, name).shade).toBe("var(--theme-accent-tint)");
      expect(paint(1, revenue)).toEqual({});
    });

    it("shows a cell's color over its heat, and its heat over its row's color", () => {
      const cells = { revenue: { heat: "sequential" }, rate: { show: "bar" } } as const;
      const whole = paints(rows, cells, [{ ...big, color: "warning" }]);
      expect(whole(1, revenue).shade).toBe(shade("series", 45));
      expect(whole(1, rate)).toEqual({
        shade: "var(--theme-warning-bg)",
        bar: {
          left: 0,
          width: 100,
          zero: 0,
          side: "positive",
          zeroAxis: false,
          color: "series",
        },
      });
      const cell = paints(rows, cells, [{ ...big, cell: "revenue", color: "bad" }]);
      expect(cell(1, revenue).shade).toBe("var(--theme-bad-bg)");
    });
  });
});
