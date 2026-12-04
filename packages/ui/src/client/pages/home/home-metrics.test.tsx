// @vitest-environment happy-dom
// Home's number tiles, over a fake API: each tile loads, fails, or is restricted on its own.
import type { CalendarResult, HomeMetricResult, HomeMetrics } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ApiError, type Api, type HomeMetricAnswer } from "../../api.ts";
import type { Load } from "../../data/load.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { failing, fakeApi, never } from "../../../../test/client/fake-api.ts";
import { HomeMetricsSection } from "./home-metrics.tsx";

/** Wednesday morning in New York, where the client is. */
const NOW = new Date("2026-11-18T14:00:00.000Z");
const CALENDAR: Load<CalendarResult> = {
  state: "loaded",
  value: { weekStart: "monday", timezone: "America/New_York" },
};

const PERIOD: HomeMetrics["period"] = {
  current: { first: "2026-11-11", last: "2026-11-17" },
  previous: { first: "2026-11-04", last: "2026-11-10" },
};

const METRICS: HomeMetrics = {
  metrics: [
    {
      name: "sales.net_revenue",
      icon: "circle-dollar-sign",
      title: "Net revenue",
      better: "higher",
    },
    { name: "orders.count", icon: "shopping-cart", title: "Orders", better: "higher" },
  ],
  period: PERIOD,
  chosen: false,
  canChoose: false,
  canRefresh: false,
};

/** One number for each period, as home.metric.run returns it. */
function answer(name: string, current: number, previous: number, asOf?: string): HomeMetricAnswer {
  const result: HomeMetricResult = {
    columns: [{ name, title: name, type: "number", better: "higher" }],
    current: {
      dates: { match: "in", periods: [PERIOD.current] },
      rows: [{ [name]: current }],
      truncated: false,
    },
    comparison: {
      compare: "previous_period",
      dates: { match: "in", periods: [PERIOD.previous] },
      rows: [{ [name]: previous }],
      truncated: false,
    },
    note: null,
    trend: { current: [1, 3, 2], previous: [1, 1, 2] },
  };
  return asOf === undefined ? result : { ...result, asOf };
}

const NUMBERS: Readonly<Record<string, HomeMetricAnswer>> = {
  "sales.net_revenue": answer("sales.net_revenue", 41_200, 40_000, "2026-11-18T11:00:00Z"),
  "orders.count": answer("orders.count", 900, 1000, "2026-11-18T10:00:00Z"),
};

function show(commands: Partial<Api>): void {
  const api = fakeApi({
    listHomeMetrics: async () => Promise.resolve(METRICS),
    runHomeMetric: async (metric) => {
      const found = NUMBERS[metric];
      return found === undefined ? Promise.reject(new Error("No number.")) : Promise.resolve(found);
    },
    ...commands,
  });
  render(<HomeMetricsSection api={api} calendar={CALENDAR} now={NOW} />);
}

const tile = async (title: string): Promise<HTMLElement> => {
  const heading = await screen.findByRole("heading", { name: title });
  const found = heading.closest("li");
  if (found === null) {
    throw new Error(`${title} has no tile.`);
  }
  return found;
};

test("shows a tile for each metric, with its number and its change", async () => {
  show({});
  const revenue = await tile("Net revenue");
  await within(revenue).findByText("41,200");
  expect(within(revenue).getByText("3%")).toBeTruthy();
  expect(within(revenue).getByText("vs. previous period")).toBeTruthy();
  const orders = await tile("Orders");
  await within(orders).findByText("900");
  expect(within(orders).getByText("10%")).toBeTruthy();
  expect(within(revenue).getByRole("link", { name: "Net revenue" }).getAttribute("href")).toBe(
    "/metrics#sales.net_revenue",
  );
});

test("writes a large amount of money without cents, and a small one with them", async () => {
  const money = (value: number): HomeMetricAnswer => {
    const result = answer("sales.net_revenue", value, value);
    const columns = result.columns.map((column) => ({ ...column, format: "currency" }));
    return { ...result, columns };
  };
  const one = async (): Promise<HomeMetrics> =>
    Promise.resolve({ ...METRICS, metrics: METRICS.metrics.slice(0, 1) });
  show({ listHomeMetrics: one, runHomeMetric: async () => Promise.resolve(money(41_280)) });
  expect(await within(await tile("Net revenue")).findByText("$41,280")).toBeTruthy();
  cleanup();
  show({ listHomeMetrics: one, runHomeMetric: async () => Promise.resolve(money(34.86)) });
  expect(await within(await tile("Net revenue")).findByText("$34.86")).toBeTruthy();
});

test("compacts millions on Home tiles and keeps overflow contained inside the card", async () => {
  const money = (value: number): HomeMetricAnswer => {
    const result = answer("sales.net_revenue", value, 16_780);
    const columns = result.columns.map((column) => ({ ...column, format: "currency" }));
    return { ...result, columns };
  };
  const one = async (): Promise<HomeMetrics> =>
    Promise.resolve({ ...METRICS, metrics: METRICS.metrics.slice(0, 1) });
  show({ listHomeMetrics: one, runHomeMetric: async () => Promise.resolve(money(2_290_226)) });
  const card = await tile("Net revenue");
  expect(card.classList.contains("overflow-hidden")).toBe(true);
  expect(await within(card).findByText("$2.3M")).toBeTruthy();
});

test("draws each tile's days as a small line, with water under it, over the days before", async () => {
  show({});
  const revenue = await tile("Net revenue");
  await within(revenue).findByText("41,200");
  const drawn = [...revenue.querySelectorAll("path[data-line]")].map((path) =>
    path.getAttribute("data-line"),
  );
  expect(drawn).toEqual(["water", "previous", "current"]);
});

test("says which days the tiles cover, and how fresh the oldest number is", async () => {
  show({});
  await screen.findByText("Last 7 completed days");
  const region = screen.getByRole("region", { name: "Metrics" });
  expect(region.textContent).toContain("Nov 11 – 17, 2026");
  expect(region.textContent).toContain("vs. previous period, Nov 4 – 10, 2026");
  // Nothing is in progress over completed days.
  expect(within(region).queryByText(/is in progress/)).toBeNull();
  expect(within(region).queryByText("In progress")).toBeNull();
  await within(region).findByText("As of 5:00 AM");
});

test("does not show previous-period freshness while new values load", async () => {
  const listHomeMetrics = vi.fn<Api["listHomeMetrics"]>().mockResolvedValue(METRICS);
  const runHomeMetric = vi.fn<Api["runHomeMetric"]>(async (metric) =>
    Promise.resolve(NUMBERS[metric] ?? answer(metric, 10, 20)),
  );
  show({ listHomeMetrics, runHomeMetric });
  await screen.findByText("As of 5:00 AM");
  listHomeMetrics.mockResolvedValue({
    ...METRICS,
    period: { ...PERIOD, previous: { first: "2026-10-11", last: "2026-10-17" } },
  });
  runHomeMetric.mockImplementation(never);
  act(reportWrote);
  await screen.findByText(/Oct 11 – 17, 2026/);
  expect(screen.queryByText(/^As of/u)).toBeNull();
});

test("leaves out the time while a tile is still loading", async () => {
  show({
    runHomeMetric: async (metric) =>
      metric === "orders.count"
        ? never()
        : Promise.resolve(NUMBERS["sales.net_revenue"] ?? never()),
  });
  const revenue = await tile("Net revenue");
  await within(revenue).findByText("41,200");
  expect(within(await tile("Orders")).getByRole("status", { name: "Loading" })).toBeTruthy();
  expect(screen.queryByText(/^As of/u)).toBeNull();
});

test("says Restricted in the one tile the person can't query", async () => {
  show({
    runHomeMetric: async (metric) =>
      metric === "orders.count"
        ? failing("You can't query orders.count.", "restricted")()
        : Promise.resolve(NUMBERS["sales.net_revenue"] ?? never()),
  });
  expect(await within(await tile("Orders")).findByText("Restricted")).toBeTruthy();
  expect(await within(await tile("Net revenue")).findByText("41,200")).toBeTruthy();
});

test("offers Retry in a tile that failed, and reads the number again", async () => {
  const run = vi
    .fn<Api["runHomeMetric"]>()
    .mockImplementationOnce(failing("Cube didn't answer within 2 minutes."))
    .mockImplementation(async (metric) => Promise.resolve(NUMBERS[metric] ?? never()));
  show({
    listHomeMetrics: async () =>
      Promise.resolve({ ...METRICS, metrics: METRICS.metrics.slice(0, 1) }),
    runHomeMetric: run,
  });
  const revenue = await tile("Net revenue");
  fireEvent.click(await within(revenue).findByRole("button", { name: "Retry" }));
  await within(revenue).findByText("41,200");
  expect(run).toHaveBeenCalledTimes(2);
});

test("says so when the workspace names no metrics for Home", async () => {
  show({ listHomeMetrics: async () => Promise.resolve({ ...METRICS, metrics: [] }) });
  const note = await screen.findByRole("note");
  expect(note.textContent).toContain("No metrics on Home yet");
  expect(within(note).getByRole("link", { name: "Browse metrics" }).getAttribute("href")).toBe(
    "/metrics",
  );
});

test("shows nothing when the list can't be read", async () => {
  const list = vi.fn(failing("Cube didn't answer."));
  show({ listHomeMetrics: list });
  await waitFor(() => {
    expect(list).toHaveBeenCalled();
  });
  await waitFor(() => {
    expect(screen.queryByRole("region", { name: "Metrics" })).toBeNull();
  });
});

test("has no refresh button for a person who can't refresh", async () => {
  show({});
  await screen.findByText("As of 5:00 AM");
  expect(screen.queryByRole("button", { name: "Refresh the numbers" })).toBeNull();
});

test("refreshes the numbers and reads each tile again", async () => {
  let refreshed = false;
  show({
    listHomeMetrics: async () => Promise.resolve({ ...METRICS, canRefresh: true }),
    refreshHome: async () => {
      refreshed = true;
      return Promise.resolve();
    },
    runHomeMetric: async (metric) =>
      Promise.resolve(
        refreshed
          ? answer(metric, 43_500, 40_000, "2026-11-18T13:00:00Z")
          : (NUMBERS[metric] ?? never()),
      ),
  });
  const revenue = await tile("Net revenue");
  await within(revenue).findByText("41,200");
  fireEvent.click(screen.getByRole("button", { name: "Refresh the numbers" }));
  await within(revenue).findByText("43,500");
  await screen.findByText("As of 8:00 AM");
  expect(screen.getByRole("button", { name: "Refresh the numbers" })).toBeTruthy();
});

test("says why a refresh failed, and keeps the numbers", async () => {
  show({
    listHomeMetrics: async () => Promise.resolve({ ...METRICS, canRefresh: true }),
    refreshHome: async () =>
      Promise.reject(new ApiError("Cube didn't answer.", { code: "failed" })),
  });
  const revenue = await tile("Net revenue");
  await within(revenue).findByText("41,200");
  fireEvent.click(screen.getByRole("button", { name: "Refresh the numbers" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Cube didn't answer.");
  expect(within(revenue).getByText("41,200")).toBeTruthy();
});
