import type { Dates, PulsePeriod, PulseResult, SkillSummary } from "@dipper/core/browser";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { HomeMetricAnswer } from "../api.ts";
import { PulseTab, type PulseApi } from "./pulse-tab.tsx";

afterEach(cleanup);

const span = (first: string, last: string): Dates => ({ match: "in", periods: [{ first, last }] });

const CURRENT_DATES = span("2026-12-21", "2026-12-27");
const PREVIOUS_DATES = span("2026-12-14", "2026-12-20");

const PULSE: PulseResult = {
  mode: "sync_home",
  period: "7d",
  canChoose: true,
  dates: { current: CURRENT_DATES, previous: PREVIOUS_DATES },
  metrics: [
    { name: "sales.net_revenue", title: "Net revenue", icon: "chart" },
    { name: "orders.count", title: "Orders", icon: "chart" },
  ],
};

const READING = (metric: string, value: number): HomeMetricAnswer => ({
  columns: [
    {
      name: metric,
      title: metric,
      type: "number",
      format: metric === "sales.net_revenue" ? "currency" : "integer",
      better: "higher",
    },
  ],
  current: { rows: [{ [metric]: value }], dates: CURRENT_DATES, truncated: false },
  comparison: {
    compare: "previous_period",
    rows: [{ [metric]: value * 0.9 }],
    dates: PREVIOUS_DATES,
    truncated: false,
  },
  note: null,
  trend: { current: [10, 20, 30], previous: [9, 18, 25] },
  asOf: "2026-12-28T11:00:00Z",
});

const SKILLS: readonly SkillSummary[] = [
  { name: "weekly-review", description: "Weekly numbers", kind: "built-in" },
];

function makeApi(): PulseApi {
  return {
    calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
    pulseGet: async () => Promise.resolve(PULSE),
    pulseSet: async (input) => Promise.resolve({ ...PULSE, period: input.period ?? PULSE.period }),
    runPulseMetric: async (metric: string, period: PulsePeriod) =>
      Promise.resolve(READING(metric, period === "30d" ? 184_300 : 42_810)),
    listSkills: async () => Promise.resolve([...SKILLS]),
  };
}

describe("PulseTab", () => {
  it("renders all metrics collapsed by default and expands one on tap", async () => {
    const prompts: string[] = [];
    const view = render(
      <PulseTab
        api={makeApi()}
        chatAvailable
        period="7d"
        onPeriodChange={() => undefined}
        onAskChat={(prompt) => {
          prompts.push(prompt);
        }}
      />,
    );

    await waitFor(() => {
      expect(view.getByText("Net revenue")).toBeTruthy();
      expect(view.getByText("$42,810")).toBeTruthy();
    });

    // Collapsed by default: no "Ask Dipper why" button visible yet.
    expect(view.queryByRole("button", { name: "Ask Dipper why" })).toBeNull();

    // Tap Net revenue to expand it.
    fireEvent.click(view.getByRole("button", { name: /Net revenue/u }));
    const askWhy = view.getByRole("button", { name: "Ask Dipper why" });
    expect(askWhy).toBeTruthy();

    fireEvent.click(askWhy);
    expect(prompts[0]).toContain("Net revenue");
    expect(prompts[0]).toContain("7 completed days");
  });

  it("opens Chat when tapping Edit or a pinned skill, and hides both when chat is off", async () => {
    const prompts: string[] = [];
    const view = render(
      <PulseTab
        api={makeApi()}
        chatAvailable
        period="7d"
        onPeriodChange={() => undefined}
        onAskChat={(prompt) => {
          prompts.push(prompt);
        }}
      />,
    );

    await waitFor(() => {
      expect(view.getByRole("button", { name: "Edit" })).toBeTruthy();
      expect(view.getByRole("button", { name: "weekly-review" })).toBeTruthy();
    });

    fireEvent.click(view.getByRole("button", { name: "Edit" }));
    fireEvent.click(view.getByRole("button", { name: "weekly-review" }));
    expect(prompts).toEqual([
      "I'd like to customize the metrics on my phone Pulse.",
      "/weekly-review",
    ]);

    cleanup();
    const noChat = render(
      <PulseTab
        api={makeApi()}
        chatAvailable={false}
        period="7d"
        onPeriodChange={() => undefined}
        onAskChat={() => undefined}
      />,
    );
    await waitFor(() => {
      expect(noChat.getByText("Net revenue")).toBeTruthy();
    });
    expect(noChat.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(noChat.queryByText("Kick something off")).toBeNull();
  });
});
