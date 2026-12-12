// A KPI's sparkline (concept/apps.md#components): its own dataset split by date with
// `sparkline: true`, or a dataset it names, drawn under the number, which stays the dataset's own.
import type { App, DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../../scripts/test/stubs.ts";
import type { Api } from "../../api.ts";
import { fakeApi, THEME } from "../../../../test/client/fake-api.ts";
import { AppView } from "../../app-view/app-view.tsx";

beforeEach(() => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
});

const RATE = "orders.conversion_rate";

const app = (sparkline: boolean | string | undefined): App => ({
  id: "sales",
  title: "Sales",
  inputs: { range: { type: "date_range" } },
  datasets: {
    totals: {
      measures: [RATE],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      compare: true,
    },
    weekly: {
      measures: [RATE],
      timeDimension: { dimension: "orders.ordered_at", granularity: "week", dateRange: "$range" },
      compare: true,
    },
  },
  layout: [
    {
      id: "rate",
      type: "kpi",
      at: { x: 0, y: 0, w: 4, h: 11 },
      dataset: "totals",
      field: RATE,
      ...(sparkline === undefined ? {} : { sparkline }),
    },
  ],
});

const columns: DatasetResult["columns"] = [
  { name: RATE, title: "Conversion rate", type: "number", format: "percent" },
];

/** One row for the whole period: the rate as the model weighs it, not an average of the points. */
const total: DatasetResult = {
  columns,
  current: { dates: null, rows: [{ [RATE]: 0.25 }], truncated: false },
  comparison: null,
  note: null,
};

const WEEK = "orders.ordered_at.week";

const rates = (values: readonly number[]) => values.map((value) => ({ [RATE]: value }));

/** The weeks of November, each with its rate. */
const weekly = (values: readonly number[]) =>
  rates(values).map((row, index) => ({
    ...row,
    [WEEK]: `2026-11-${String(2 + 7 * index).padStart(2, "0")}T00:00:00.000`,
  }));

const points: DatasetResult = {
  columns: [{ name: WEEK, title: "Ordered at", type: "time" }, ...columns],
  current: { dates: null, rows: weekly([0.1, 0.5, 0.2]), truncated: false },
  comparison: {
    compare: "previous_period",
    dates: { match: "in", periods: [] },
    rows: rates([0.3, 0.2, 0.4]),
    truncated: false,
  },
  note: null,
};

/** Draws the app, with each read answered: the trend's rows for a split or the weekly dataset. */
function show(sparkline: boolean | string | undefined) {
  const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset, _inputs, options) =>
    Promise.resolve(options?.sparkline === true || dataset === "weekly" ? points : total),
  );
  const { container } = render(
    <AppView
      app={app(sparkline)}
      theme={THEME}
      weekStart="monday"
      timezone="America/New_York"
      api={fakeApi({ runDataset })}
    />,
  );
  const reads = () =>
    runDataset.mock.calls.map(([, dataset, , options]) => [dataset, options?.sparkline]);
  return { container, reads };
}

const lineOf = (container: HTMLElement, which: "current" | "previous") =>
  container.querySelector(`[data-line="${which}"]`);

it("splits the KPI's own dataset by date with sparkline: true", async () => {
  const { container, reads } = show(true);
  expect(await screen.findByText("25%")).toBeTruthy();
  await waitFor(() => {
    expect(lineOf(container, "current")).not.toBeNull();
  });
  expect(lineOf(container, "previous")).not.toBeNull();
  expect(reads()).toEqual([
    ["totals", undefined],
    ["totals", true],
  ]);
});

it("draws a dataset the KPI names, keeping the number its own dataset's", async () => {
  const { container, reads } = show("weekly");
  expect(await screen.findByText("25%")).toBeTruthy();
  await waitFor(() => {
    expect(lineOf(container, "current")).not.toBeNull();
  });
  expect(reads()).toEqual([
    ["totals", undefined],
    ["weekly", undefined],
  ]);
});

it("draws no line and reads nothing more without a sparkline", async () => {
  const { container, reads } = show(undefined);
  expect(await screen.findByText("25%")).toBeTruthy();
  expect(container.querySelector('[data-slot="sparkline"]')).toBeNull();
  expect(reads()).toEqual([["totals", undefined]]);
});

it("names a week's date and rate, written as the KPI writes it, while the pointer scrubs the line", async () => {
  const { container } = show(true);
  const scrub = await waitFor(() => {
    const found = container.querySelector<HTMLElement>('[data-slot="sparkline-scrub"]');
    expect(found).not.toBeNull();
    return found;
  });
  if (scrub === null) {
    return;
  }
  vi.spyOn(scrub, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 40));
  fireEvent.pointerMove(scrub, { clientX: 100, clientY: 20 });
  expect(screen.getByRole("tooltip").textContent).toBe("Nov 9, 2026Conversion rate50%");
});
