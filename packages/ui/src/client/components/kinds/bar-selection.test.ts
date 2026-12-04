import { expect, it } from "vitest";
import { chartData } from "../../data/series.ts";
import { BY_CHANNEL, CHANNEL, REVENUE, REVENUE_WEEKLY } from "../../../../stories/sample.ts";
import { barSelection } from "./bar-selection.ts";

const chart = { y: [REVENUE.name] };
const timeDimension = { dimension: "sales.happened_at", granularity: "week" } as const;
const context = {
  app: "weekly-sales",
  component: "revenue",
  dataset: "revenue_by_channel",
  inputs: { channel: "all" },
  cube: { measures: [REVENUE.name], dimensions: [CHANNEL.name] },
};

it("uses the raw category and original chart inputs and dates", () => {
  const data = chartData(chart, BY_CHANNEL, {}, [CHANNEL.name]);
  expect(data).not.toBeNull();
  expect(data && barSelection({ ...context, data, result: BY_CHANNEL }, 0, "s0")).toMatchObject({
    categories: [{ member: CHANNEL.name, value: "Online store" }],
    metric: REVENUE.name,
    dates: BY_CHANNEL.current.dates,
    inputs: { channel: "all" },
  });
});

it("takes the previous bucket and period from a comparison bar", () => {
  const data = chartData(chart, REVENUE_WEEKLY, {}, [timeDimension.dimension]);
  expect(data).not.toBeNull();
  expect(
    data &&
      barSelection(
        { ...context, cube: { ...context.cube, timeDimension }, data, result: REVENUE_WEEKLY },
        0,
        "s0_cmp",
      ),
  ).toMatchObject({
    bucket: {
      member: timeDimension.dimension,
      granularity: "week",
      start: "2026-01-05T00:00:00.000",
    },
    dates: REVENUE_WEEKLY.comparison?.dates,
  });
});

it("keeps both a category and a week when weeks are drawn as separate series", () => {
  const result = {
    ...REVENUE_WEEKLY,
    columns: [...REVENUE_WEEKLY.columns, CHANNEL],
    current: {
      ...REVENUE_WEEKLY.current,
      rows: REVENUE_WEEKLY.current.rows.map((row) => ({ ...row, [CHANNEL.name]: "Paid Search" })),
    },
  };
  const data = chartData({ ...chart, x: CHANNEL.name }, result, {}, [
    CHANNEL.name,
    timeDimension.dimension,
  ]);
  expect(
    data &&
      barSelection(
        { ...context, cube: { ...context.cube, timeDimension }, data, result },
        0,
        "s0_0",
      ),
  ).toMatchObject({
    categories: [{ member: CHANNEL.name, value: "Paid Search" }],
    bucket: {
      member: timeDimension.dimension,
      granularity: "week",
      start: "2026-03-02T00:00:00.000",
    },
  });
});

it("does not attach a mutable date bound instead of the dates the chart used", () => {
  const data = chartData(chart, BY_CHANNEL, {}, [CHANNEL.name]);
  if (data === null) {
    throw new Error("Expected a chart.");
  }
  const filters = [
    { member: "sales.happened_at", operator: "afterDate" as const, values: ["$range.start"] },
  ];
  expect(
    barSelection(
      { ...context, cube: { ...context.cube, filters }, data, result: BY_CHANNEL },
      0,
      "s0",
    ),
  ).toBeUndefined();
});
