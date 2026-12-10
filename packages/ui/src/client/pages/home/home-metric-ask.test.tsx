// @vitest-environment happy-dom
// The question a Home tile offers the chat about its number.
import type { CalendarResult, HomeMetrics } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { HomeMetricAnswer } from "../../api.ts";
import type { Load } from "../../data/load.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { HomeMetricsSection } from "./home-metrics.tsx";

afterEach(cleanup);

const NOW = new Date("2026-11-18T14:00:00.000Z");
const CALENDAR: Load<CalendarResult> = {
  state: "loaded",
  value: { weekStart: "monday", timezone: "America/New_York" },
};
const PERIOD: HomeMetrics["period"] = {
  current: { first: "2026-11-11", last: "2026-11-17" },
  previous: { first: "2026-11-04", last: "2026-11-10" },
};
const NAME = "sales.net_revenue";
const METRICS: HomeMetrics = {
  metrics: [{ name: NAME, icon: "circle-dollar-sign", title: "Net revenue", better: "higher" }],
  period: PERIOD,
  chosen: false,
  canChoose: false,
  canRefresh: false,
};
const NUMBER: HomeMetricAnswer = {
  columns: [{ name: NAME, title: NAME, type: "number", better: "higher" }],
  current: {
    dates: { match: "in", periods: [PERIOD.current] },
    rows: [{ [NAME]: 41_200 }],
    truncated: false,
  },
  comparison: {
    compare: "previous_period",
    dates: { match: "in", periods: [PERIOD.previous] },
    rows: [{ [NAME]: 40_000 }],
    truncated: false,
  },
  note: null,
  trend: { current: [1, 3, 2], previous: [1, 1, 2] },
};

const api = fakeApi({
  listHomeMetrics: async () => Promise.resolve(METRICS),
  runHomeMetric: async () => Promise.resolve(NUMBER),
});

test("with the chat, a tile asks why its metric changed, naming it", async () => {
  const chat: PageChat = { conversations: [], ask: vi.fn(), open: vi.fn() };
  render(
    <PageChatProvider value={chat}>
      <HomeMetricsSection api={api} calendar={CALENDAR} now={NOW} />
    </PageChatProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Why did this change?" }));
  expect(chat.ask).toHaveBeenCalledWith({ text: "Why did Net revenue change?" });
});

test("without the chat, a tile offers no question", async () => {
  render(<HomeMetricsSection api={api} calendar={CALENDAR} now={NOW} />);
  await screen.findByText("Net revenue");
  await screen.findByText(/41,200/);
  expect(screen.queryByRole("button", { name: "Why did this change?" })).toBeNull();
});
