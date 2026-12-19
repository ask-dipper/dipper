import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import type { SeriesComponent } from "@dipper/core/browser";
import type { BarSelection } from "@dipper/agent/browser";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { REVENUE, REVENUE_WEEKLY, WEEKLY_SALES } from "../../../../stories/sample.ts";
import { reduceMotion } from "../../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../../test/client/components/sized-observer.ts";
import { PageProvider, type Page } from "../../page.ts";
import { EditProvider } from "../../data/app-edit.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { drawSeries } from "./series.tsx";

beforeEach(reduceMotion);
beforeEach(sizeCharts);

const timeDimension = { dimension: "sales.happened_at", granularity: "week" } as const;
function draw(
  compare: boolean,
  changes: Partial<Page> = {},
  min = 0,
  editing = false,
  spec?: Partial<SeriesComponent>,
) {
  const result = compare ? REVENUE_WEEKLY : { ...REVENUE_WEEKLY, comparison: null };
  const page: Page = {
    app: WEEKLY_SALES,
    inputs: { channel: "Online store" },
    api: fakeApi({}),
    datasets: new Map([["revenue_weekly", { state: "loaded", value: result }]]),
    slotMap: {},
    weekStart: "monday",
    timezone: "America/New_York",
    ...changes,
  };
  const choose = vi.fn<(selection: BarSelection) => void>();
  const component = Array.isArray(WEEKLY_SALES.layout)
    ? WEEKLY_SALES.layout.find((c) => c.id === "rev_trend")
    : undefined;
  if (component?.type !== "line" || "placeholder" in component) {
    throw new Error("Expected a line chart");
  }
  const { container } = render(
    <PageChatProvider
      value={{ askAboutBar: choose, ask: vi.fn(), open: vi.fn(), conversations: undefined }}
    >
      <EditProvider value={editing ? vi.fn() : undefined}>
        <PageProvider value={page}>
          {drawSeries({ ...component, ...spec, y_axis: { min } }).view}
        </PageProvider>
      </EditProvider>
    </PageChatProvider>,
  );
  return { choose, container };
}

it("asks about one named percentage on a derived date axis", async () => {
  const result = {
    ...REVENUE_WEEKLY,
    columns: [
      { name: "day", title: "Day", type: "time" as const },
      { name: "east", title: "East", type: "number" as const },
      { name: "west", title: "West", type: "number" as const },
    ],
    current: {
      dates: null,
      truncated: false,
      rows: [
        { day: "2026-03-02", east: 0.72, west: 0.86 },
        { day: "2026-03-03", east: 0.65, west: 0.93 },
      ],
    },
    comparison: null,
  };
  const { choose } = draw(
    false,
    {
      app: {
        ...WEEKLY_SALES,
        datasets: {
          revenue_weekly: { source: "derived", sql: "SELECT day, east, west FROM rates" },
        },
      },
      datasets: new Map([["revenue_weekly", { state: "loaded", value: result }]]),
    },
    0,
    false,
    { x: "day", y: ["east", "west"], format: { style: "percent", decimals: 0 } },
  );
  fireEvent.keyDown(screen.getByRole("group", { name: /Line chart/ }), { key: "Home" });
  fireEvent.click(await screen.findByRole("button", { name: /Ask about .*West.*86%/ }));
  expect(choose.mock.calls[0]?.[0]).toMatchObject({
    derivedPeriod: "current",
    metric: "west",
    point: { value: 0.86 },
    bucket: { member: "day", start: "2026-03-02", granularity: "exact" },
    inputs: { channel: "Online store" },
  });
});

it("pins a derived comparison to the original date range", async () => {
  const { choose } = draw(true, {
    app: {
      ...WEEKLY_SALES,
      inputs: { range: { type: "date_range" } },
      datasets: {
        totals: {
          measures: [REVENUE.name],
          timeDimension: { ...timeDimension, dateRange: "$range" },
        },
        revenue_weekly: { source: "derived", sql: "SELECT * FROM totals", compare: true },
      },
    },
    inputs: { range: { operator: "in_last", unit: "week", count: 8, compare: "previous_period" } },
  });
  fireEvent.keyDown(screen.getByRole("group", { name: /Line chart/ }), { key: "Home" });
  fireEvent.click(await screen.findByRole("button", { name: /Ask about .*35,100/ }));
  expect(choose.mock.calls[0]?.[0]).toMatchObject({
    derivedPeriod: "comparison",
    inputs: {
      range: {
        operator: "between",
        start: "2026-03-02",
        end: "2026-04-26",
        compare: "previous_period",
      },
    },
  });
});

it("withholds derived selections for an unresolved SQL date bound", () => {
  draw(false, {
    app: {
      ...WEEKLY_SALES,
      inputs: { range: { type: "date_range" } },
      datasets: {
        revenue_weekly: { source: "derived", sql: "SELECT $range.start AS day FROM totals" },
      },
    },
    inputs: { range: { operator: "in_current", unit: "month" } },
    datasets: new Map([
      [
        "revenue_weekly",
        {
          state: "loaded",
          value: {
            ...REVENUE_WEEKLY,
            current: { ...REVENUE_WEEKLY.current, dates: null },
            comparison: null,
          },
        },
      ],
    ]),
  });
  expect(screen.queryByRole("group", { name: /Line chart/ })).toBeNull();
});

it("hides point chat before the first change in edit mode", async () => {
  const { container } = draw(false, {}, 0, true);
  await waitFor(() => {
    expect(container.querySelector("svg path[d]")).not.toBeNull();
  });
  expect(container.querySelector("[data-point-action]")).toBeNull();
});

it("leaves draft previews read-only", async () => {
  const { container } = draw(false, { changed: new Set() });
  await waitFor(() => {
    expect(container.querySelector("svg path[d]")).not.toBeNull();
  });
  expect(screen.queryByRole("group", { name: /Line chart/ })).toBeNull();
});

it("pins a day without opening chat until the person asks", async () => {
  const { choose, container } = draw(false);
  await waitFor(() => {
    expect(container.querySelector("[data-point-action]")).not.toBeNull();
  });
  const plot = container.querySelector("[data-point-action]");
  if (!plot) {
    throw new Error("Missing plot");
  }
  fireEvent.click(plot, { clientX: 1 });
  const ask = await screen.findByRole("button", { name: "Ask about this value" });
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(ask);
  expect(choose.mock.calls[0]?.[0].label).toContain("$36,200");
  expect(choose).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      metric: REVENUE.name,
      inputs: { channel: "Online store" },
      point: { value: 36200 },
      bucket: {
        member: timeDimension.dimension,
        granularity: "week",
        start: "2026-03-02T00:00:00.000",
      },
    }),
  );
});

it("keeps the comparison dates and matching current value when asking about the dashed line", async () => {
  const { choose } = draw(true);
  const chart = screen.getByRole("group", { name: /Line chart/ });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  const previous = await screen.findByRole("button", { name: /Ask about .*35,100/ });
  expect(screen.getByRole("button", { name: /Ask about .*36,200/ })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Ask about this value" })).toBeNull();
  fireEvent.click(previous);
  expect(choose).toHaveBeenCalledTimes(1);
  expect(choose.mock.calls[0]?.[0]).toMatchObject({
    dates: REVENUE_WEEKLY.comparison?.dates,
    point: { value: 35100, comparison: { value: 36200, dates: REVENUE_WEEKLY.current.dates } },
  });
});

it("keeps keyboard navigation on the chart across a clipped value", async () => {
  draw(false, {}, 38000);
  const chart = screen.getByRole("group", { name: /Line chart/ });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  const ask = await screen.findByRole("button", { name: "Ask about this value" });
  ask.focus();
  fireEvent.keyDown(ask, { key: "ArrowLeft" });
  await waitFor(() => {
    expect(document.activeElement === chart).toBe(true);
  });
});

it("dismisses a pinned point without asking", async () => {
  const { choose } = draw(false);
  const chart = screen.getByRole("group", { name: /Line chart/ });
  fireEvent.keyDown(chart, { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("button", { name: "Ask about this value" }), {
    key: "Escape",
  });
  expect(choose).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("returns focus to the chart after dismissing with the shared button", async () => {
  const { choose } = draw(false);
  const chart = screen.getByRole("group", { name: /Line chart/ });
  fireEvent.keyDown(chart, { key: "Home" });
  const dismiss = await screen.findByRole("button", { name: "Dismiss selection" });
  expect(dismiss.dataset["slot"]).toBe("button");
  dismiss.focus();
  fireEvent.click(dismiss);
  expect(document.activeElement === chart).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(choose).not.toHaveBeenCalled();
});
