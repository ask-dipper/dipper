import { describe, expect, it } from "bun:test";
import type { ChartSeries } from "./series.ts";
import { percentRows, RAW, stackedRows, stackOf, totals } from "./stack.ts";

const revenue = {
  name: "sales.net_revenue",
  title: "Sales Net Revenue",
  shortTitle: "Net Revenue",
  type: "number" as const,
  aggType: "sum",
};
const returns = { ...revenue, name: "sales.returns", shortTitle: "Returns" };
const orders = { ...revenue, name: "orders.count", shortTitle: "Orders", aggType: "count" };
const average = {
  ...revenue,
  name: "orders.average_order_value",
  shortTitle: "Average Order Value",
  aggType: "number",
};

const seriesOf = (
  column: ChartSeries["column"],
  key: string,
  splitValue?: string,
): ChartSeries => ({
  key,
  label: splitValue ?? column.shortTitle ?? column.title,
  column,
  color: "var(--chart-1)",
  ...(splitValue === undefined ? {} : { splitValue }),
});

describe("stackOf", () => {
  it("stacks one summed measure split by a dimension", () => {
    const series = [seriesOf(revenue, "s0_0", "Online"), seriesOf(revenue, "s1_0", "Wholesale")];
    expect(stackOf(series)).toEqual({ stacked: true });
  });

  it("stacks sums and counts that have no split, one segment per measure", () => {
    expect(stackOf([seriesOf(revenue, "s0"), seriesOf(returns, "s1")])).toEqual({ stacked: true });
    expect(stackOf([seriesOf(orders, "s0")])).toEqual({ stacked: true });
  });

  it("stacks derived SQL columns that carry no aggType", () => {
    const { aggType: _sum, ...derived } = revenue;
    expect(
      stackOf([seriesOf(derived, "s0"), seriesOf({ ...derived, name: "other" }, "s1")]),
    ).toEqual({
      stacked: true,
    });
  });

  it.each(["number", "avg", "countDistinct"])(
    "doesn't stack a measure whose aggregation is %s, and says which",
    (aggType) => {
      const column = { ...average, aggType };
      const series = [seriesOf(column, "s0_0", "Online"), seriesOf(column, "s1_0", "Wholesale")];
      expect(stackOf(series)).toEqual({
        stacked: false,
        reason:
          "Not stacked: Average Order Value isn't a sum or a count, so its parts don't add up.",
      });
    },
  );

  it("doesn't stack several measures under each value of a split", () => {
    const series = [
      seriesOf(revenue, "s0_0", "Online"),
      seriesOf(returns, "s0_1", "Online"),
      seriesOf(revenue, "s1_0", "Wholesale"),
      seriesOf(returns, "s1_1", "Wholesale"),
    ];
    expect(stackOf(series)).toEqual({
      stacked: false,
      reason: "Not stacked: a stack holds one measure for each value it splits by.",
    });
  });
});

describe("totals", () => {
  const series = [
    { ...seriesOf(revenue, "s0"), comparisonKey: "s0_cmp" },
    { ...seriesOf(returns, "s1"), comparisonKey: "s1_cmp" },
  ];

  it("adds a bucket's segments, negative ones too, and its comparison's", () => {
    expect(totals(series, { s0: 100, s1: -30, s0_cmp: 80, s1_cmp: null })).toEqual({
      current: 70,
      comparison: 80,
    });
  });

  it("has no total where no segment has a value", () => {
    expect(totals(series, { s0: null, s1: null })).toEqual({ current: null, comparison: null });
  });

  it("has no comparison total without a comparison period", () => {
    expect(totals([seriesOf(revenue, "s0")], { s0: 5 })).toEqual({ current: 5 });
  });

  it("reads raw values when given the RAW suffix", () => {
    expect(
      totals(series, { s0: 0.25, s1: 0.75, [`s0${RAW}`]: 25, [`s1${RAW}`]: 75, s0_cmp: 80 }, RAW),
    ).toEqual({ current: 100, comparison: 80 });
  });
});

describe("percentRows", () => {
  const series = [seriesOf(revenue, "s0"), seriesOf(returns, "s1")];

  it("normalizes each bucket to shares of its full total and keeps raw values", () => {
    expect(
      percentRows(series, [
        { label: "Jan", s0: 25, s1: 75, s0_cmp: 40 },
        { label: "Feb", s0: 0, s1: 0 },
        { label: "Mar", s0: null, s1: 50 },
      ]),
    ).toEqual([
      { label: "Jan", s0: 0.25, s1: 0.75, s0_cmp: 40, [`s0${RAW}`]: 25, [`s1${RAW}`]: 75 },
      { label: "Feb", s0: 0, s1: 0, [`s0${RAW}`]: 0, [`s1${RAW}`]: 0 },
      { label: "Mar", s0: null, s1: 1, [`s0${RAW}`]: null, [`s1${RAW}`]: 50 },
    ]);
  });
});

describe("stackedRows", () => {
  const series = [seriesOf(revenue, "s0"), seriesOf(revenue, "s1"), seriesOf(returns, "s2")];

  it("says where each series' band starts and ends: positives up from zero, negatives down", () => {
    expect(stackedRows(series, [{ label: "Feb", s0: 100, s1: 50, s2: -30 }])).toEqual([
      {
        label: "Feb",
        s0: 100,
        s1: 50,
        s2: -30,
        s0_base: 0,
        s0_top: 100,
        s1_base: 100,
        s1_top: 150,
        s2_base: 0,
        s2_top: -30,
        __stack_low: -30,
        __stack_high: 150,
      },
    ]);
  });

  it("settles the series it is left with onto zero, and keeps the whole stack's ends", () => {
    const [row] = stackedRows(
      series,
      [{ label: "Feb", s0: 100, s1: 50, s2: -30 }],
      series.slice(1, 2),
    );
    expect(row).toMatchObject({ s1_base: 0, s1_top: 50, __stack_low: -30, __stack_high: 150 });
    expect(row).not.toHaveProperty("s0_top");
  });

  it("restacks negative bands without changing the bounds of the whole row", () => {
    const values = { s0: -12, s1: 40, s2: -8 };
    const [all] = stackedRows(series, [values]);
    expect(all).toMatchObject({ s2_base: -12, s2_top: -20, __stack_low: -20, __stack_high: 40 });
    const [last] = stackedRows(series, [values], series.slice(2));
    expect(last).toMatchObject({ s2_base: 0, s2_top: -8, __stack_low: -20, __stack_high: 40 });
    expect(last).not.toHaveProperty("s0_top");
    expect(values).toEqual({ s0: -12, s1: 40, s2: -8 });
  });

  it("counts a bucket a series lacks as zero, and leaves its own value empty", () => {
    const [row] = stackedRows(series, [{ label: "Feb", s0: null, s1: 50 }]);
    expect(row).toMatchObject({ s0: null, s0_base: 0, s0_top: 0, s1_base: 0, s1_top: 50 });
    expect(row).toMatchObject({ s2_base: 50, s2_top: 50 });
  });
});
