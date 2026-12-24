import { afterEach, beforeEach, expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import type { BarSelection } from "@dipper/agent/browser";
import type { DatasetResult, Event, SeriesComponent } from "@dipper/core/browser";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { PageChatProvider, type ChatSelection } from "../../page-chat.ts";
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

const EVENTS: Event[] = [
  {
    id: "guide",
    type: "press",
    title: "Gear guide",
    dates: { start: "2026-10-03" },
    link: "https://example.com/guide",
    added: { by: "sam@acme.com", at: "2026-10-04" },
  },
];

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
      },
      layout: [chart],
    },
    api: fakeApi({}),
    inputs: { range },
    datasets: new Map([["daily", { state: "loaded", value: result }]]),
    events: EVENTS,
    slotMap: {},
    weekStart: "monday",
    timezone: "America/New_York",
  };
}

type Asked = [BarSelection, string | undefined];

function draw(type: "line" | "stacked_bar") {
  const chart: SeriesComponent = { id: "sales", type, dataset: "daily", x: DATE, y: [METRIC] };
  const asked: Asked[] = [];
  const chat = {
    conversations: undefined,
    ask: () => undefined,
    open: () => undefined,
    askAbout: (selection: ChatSelection) => {
      if ("bar" in selection) {
        asked.push([selection.bar, selection.question]);
      }
    },
  };
  const tree = (range: string, result: DatasetResult) => (
    <div style={{ width: 800, height: 400 }}>
      <PageChatProvider value={chat}>
        <PageProvider value={pageOf(chart, range, result)}>{drawSeries(chart).view}</PageProvider>
      </PageChatProvider>
    </div>
  );
  const { rerender, container } = render(tree("october", resultIn("10", "09")));
  return {
    asked,
    container,
    filter: (range: string, result: DatasetResult) => {
      rerender(tree(range, result));
    },
  };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

it("drafts from a line point: its series, value, filters and comparison", async () => {
  const { asked } = draw("line");
  const chart = await screen.findByRole("group", { name: /^Line chart/ });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  click(/Retail · Oct 1.* · 110/);
  click("Explain this");
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject([
    {
      categories: [{ member: CHANNEL, value: "Retail" }],
      bucket: { member: DATE, granularity: "day", start: "2026-10-01T00:00:00.000" },
      inputs: { range: "october" },
      point: { value: 110, comparison: { value: 77 } },
    },
    "What explains the difference between this value and its comparison period?",
  ]);
});

it("asks afresh after the dates change or another series is picked", async () => {
  const { asked, filter } = draw("line");
  const chart = await screen.findByRole("group", { name: /^Line chart/ });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  expect(screen.getByRole("button", { name: "Break this down" })).toBeTruthy();
  filter("november", resultIn("11", "10"));
  expect(screen.queryByRole("button", { name: "Break this down" })).toBeNull();
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  click("Break this down");
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  click(/Retail · Nov 1/);
  // The series stays picked as the date moves.
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  click("Ask a question");
  expect(asked).toMatchObject([
    [
      {
        inputs: { range: "november" },
        categories: [{ value: "Online" }],
        bucket: { start: "2026-11-01T00:00:00.000" },
      },
      "Break this value down by the dimensions that say the most about it.",
    ],
    [
      { categories: [{ value: "Retail" }], bucket: { start: "2026-11-02T00:00:00.000" } },
      undefined,
    ],
  ]);
});

it("names an event on the selected date's neighbor, with its day and link", async () => {
  draw("line");
  const chart = await screen.findByRole("group", { name: /^Line chart/ });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  expect(screen.queryByRole("link", { name: "Gear guide" })).toBeNull();
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  expect(screen.getByText("Nearby")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Gear guide" }).getAttribute("href")).toBe(
    "https://example.com/guide",
  );
  expect(screen.getByText(/^Press · Oct 3/)).toBeTruthy();
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  expect(screen.queryByText("Nearby")).toBeNull();
  expect(screen.getByRole("link", { name: "Gear guide" })).toBeTruthy();
});

it("shows an event's name and day when its marker takes the focus", async () => {
  draw("stacked_bar");
  const marker = await screen.findByRole("button", { name: /^Gear guide, Press · Oct 3/ });
  expect(screen.queryByText("Gear guide", { selector: "div" })).toBeNull();
  fireEvent.focus(marker);
  expect(screen.getByText("Gear guide", { selector: "div" })).toBeTruthy();
  fireEvent.blur(marker);
  expect(screen.queryByText("Gear guide", { selector: "div" })).toBeNull();
});

it("drafts from a stacked segment, and drops the selection when the dates change", async () => {
  const { asked, filter } = draw("stacked_bar");
  const segment = await screen.findByRole("button", { name: /^Oct 2.* · Retail/ });
  fireEvent.keyDown(segment, { key: "Enter" });
  click("Explain this");
  expect(asked[0]).toMatchObject([
    {
      categories: [{ member: CHANNEL, value: "Retail" }],
      bucket: { start: "2026-10-02T00:00:00.000" },
      inputs: { range: "october" },
      displayed: { value: 210, comparison: { value: 147 } },
    },
    "What explains the difference between this value and its comparison period?",
  ]);
  fireEvent.click(await screen.findByRole("button", { name: /^Oct 1.* · Online/ }));
  expect(screen.getByRole("button", { name: "Explain this" })).toBeTruthy();
  filter("november", resultIn("11", "10"));
  expect(screen.queryByRole("button", { name: "Explain this" })).toBeNull();
  expect(asked).toHaveLength(1);
});
