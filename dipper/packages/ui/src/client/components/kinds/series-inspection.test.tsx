import { afterEach, beforeEach, expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import type { DatasetResult, SeriesComponent } from "@dipper/core/browser";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { PageProvider, type Page } from "../../page.ts";
import { drawSeries } from "./series.tsx";

/** happy-dom lays nothing out, so every box a chart measures is this size. */
class SizedBox extends ResizeObserver {
  readonly #changed: ResizeObserverCallback;
  constructor(changed: ResizeObserverCallback) {
    super(changed);
    this.#changed = changed;
  }
  override observe(target: Element): void {
    const box = { inlineSize: 800, blockSize: 400 };
    this.#changed(
      [
        {
          target,
          contentRect: new DOMRect(0, 0, 800, 400),
          borderBoxSize: [box],
          contentBoxSize: [box],
          devicePixelContentBoxSize: [box],
        },
      ],
      this,
    );
  }
}
const measured = window.ResizeObserver;
beforeEach(() => {
  window.ResizeObserver = SizedBox;
  // happy-dom rejects a canceled animation, which no browser reports.
  MotionGlobalConfig.skipAnimations = true;
});
afterEach(() => {
  window.ResizeObserver = measured;
  MotionGlobalConfig.skipAnimations = false;
});

const METRIC = "orders.net_sales";
const DATE = "orders.date";
const CHANNEL = "orders.channel";

/** Two channels over three days of a month, beside the same days a month before. */
function resultIn(month: string, before: string): DatasetResult {
  const period = (of: string, scale: number) => ({
    dates: { match: "in" as const, periods: [{ first: `2026-${of}-01`, last: `2026-${of}-03` }] },
    truncated: false,
    rows: [1, 2, 3].flatMap((day) =>
      ["Online", "Retail"].map((channel, i) => ({
        [`${DATE}.day`]: `2026-${of}-0${String(day)}T00:00:00.000`,
        [CHANNEL]: channel,
        [METRIC]: scale * (day * 10 + i),
      })),
    ),
  });
  return {
    columns: [
      { name: `${DATE}.day`, type: "time", title: "Day" },
      { name: CHANNEL, type: "string", title: "Channel" },
      { name: METRIC, type: "number", title: "Net sales" },
    ],
    current: period(month, 10),
    comparison: { compare: "previous_period", ...period(before, 7) },
    note: null,
  };
}

/** A date the chart's layer marks. */
const GUIDES: DatasetResult = {
  columns: [
    { name: "guides.date.day", type: "time", title: "Day" },
    { name: "guides.name", type: "string", title: "Guide" },
  ],
  current: {
    dates: null,
    truncated: false,
    rows: [{ "guides.date.day": "2026-10-03T00:00:00.000", "guides.name": "Gear guide" }],
  },
  comparison: null,
  note: null,
};

function pageOf(chart: SeriesComponent, range: string, result: DatasetResult): Page {
  return {
    app: {
      id: "store",
      title: "Store",
      datasets: {
        daily: {
          measures: [METRIC],
          dimensions: [CHANNEL],
          timeDimension: { dimension: DATE, granularity: "day" },
        },
        guides: {
          dimensions: ["guides.name"],
          timeDimension: { dimension: "guides.date", granularity: "day" },
        },
      },
      layout: [chart],
    },
    api: fakeApi({}),
    inputs: { range },
    datasets: new Map([
      ["daily", { state: "loaded", value: result }],
      ["guides", { state: "loaded", value: GUIDES }],
    ]),
    slotMap: {},
    weekStart: "monday",
    timezone: "America/New_York",
  };
}

function draw(type: "line" | "stacked_bar") {
  const chart: SeriesComponent = {
    ...{ id: "sales", type, dataset: "daily", x: DATE, y: [METRIC] },
    layers: [{ dataset: "guides", label: "Press", markers: "guides.name" }],
  };
  render(
    <div style={{ width: 800, height: 400 }}>
      <PageProvider value={pageOf(chart, "october", resultIn("10", "09"))}>
        {drawSeries(chart).view}
      </PageProvider>
    </div>,
  );
}

for (const type of ["line", "stacked_bar"] as const) {
  it(`inspects ${type} values and nearby marked dates by keyboard without opening chat`, async () => {
    draw(type);
    const chart = await screen.findByRole("group", { name: /chart\. Use arrow keys/u });
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(screen.queryByText("Nearby")).toBeNull();
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(screen.getByText("Nearby")).toBeTruthy();
    fireEvent.keyDown(chart, { key: "Enter" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(/^Press · Oct 3/)).toBeTruthy();
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(screen.queryByText("Nearby")).toBeNull();
    expect(screen.getByText(/^Press · Oct 3/)).toBeTruthy();
    fireEvent.keyDown(chart, { key: "Escape" });
    expect(screen.queryByText(/^Press · Oct 3/)).toBeNull();
  });
}

it("shows a marked date's name and day when its marker takes the focus", async () => {
  draw("stacked_bar");
  const marker = await screen.findByRole("button", { name: /^Gear guide, Press · Oct 3/ });
  expect(screen.queryByText("Gear guide", { selector: "div" })).toBeNull();
  fireEvent.focus(marker);
  expect(screen.getByText("Gear guide", { selector: "div" })).toBeTruthy();
  fireEvent.blur(marker);
  expect(screen.queryByText("Gear guide", { selector: "div" })).toBeNull();
});
