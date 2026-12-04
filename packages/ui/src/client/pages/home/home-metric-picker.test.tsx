// @vitest-environment happy-dom
// Choosing Home's metrics from the section's heading, over a fake API.
import type { CalendarResult, HomeMetrics, Metric, MetricList } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import type { Api, HomeChange } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import type { Load } from "../../data/load.ts";
import { failing, fakeApi, never } from "../../../../test/client/fake-api.ts";
import { HomeMetricsSection } from "./home-metrics.tsx";

const NOW = new Date("2026-11-18T14:00:00.000Z");
const CALENDAR: Load<CalendarResult> = {
  state: "loaded",
  value: { weekStart: "monday", timezone: "America/New_York" },
};

function metric(name: string, title: string, more: Partial<Metric> = {}): Metric {
  return {
    name,
    title,
    icon: "chart-line",
    aliases: [],
    targets: [],
    apps: [],
    splitBy: [],
    ...more,
  };
}

/** A metric whose cube names its date, so it can be on Home. */
const dated = (name: string, title: string): Metric =>
  metric(name, title, { date: `${name.split(".")[0] ?? ""}.happened_at` });

/** Six metrics that can be on Home, one with no date, and one that is a target. */
const ALL: MetricList = {
  metrics: [
    dated("sales.net_revenue", "Net revenue"),
    dated("sales.gross_sales", "Gross sales"),
    dated("sales.discounts", "Discounts"),
    dated("sales.return_rate", "Return rate"),
    dated("orders.count", "Orders"),
    dated("orders.average_order_value", "Average order value"),
    metric("customers.count", "Customers"),
    metric("budget.revenue_target", "Revenue target", { targetFor: "sales.net_revenue" }),
  ],
  can: { editWording: false, openCalculation: false, addMetric: false },
};

const tiles = (...names: string[]): HomeMetrics["metrics"] =>
  names.map((name) => ({
    name,
    icon: "chart-line",
    title: ALL.metrics.find((each) => each.name === name)?.title ?? name,
  }));

const HOME: HomeMetrics = {
  metrics: tiles("sales.net_revenue", "orders.count"),
  period: {
    current: { first: "2026-11-11", last: "2026-11-17" },
    previous: { first: "2026-11-04", last: "2026-11-10" },
  },
  chosen: false,
  canChoose: true,
  canRefresh: false,
};

function show(commands: Partial<Api> = {}): void {
  const api = fakeApi({
    listHomeMetrics: async () => Promise.resolve(HOME),
    runHomeMetric: never,
    listMetrics: async () => Promise.resolve(ALL),
    ...commands,
  });
  render(<HomeMetricsSection api={api} calendar={CALENDAR} now={NOW} />);
}

/** Opens the picker and returns its box. */
async function open(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: "Choose metrics" }));
  const heading = await screen.findByRole("heading", { name: "Choose up to 8 metrics" });
  await screen.findByRole("checkbox", { name: "Net revenue" });
  const box = heading.closest("[data-slot='popover-content']");
  if (!(box instanceof HTMLElement)) {
    throw new Error("The picker has no box.");
  }
  return box;
}

const box = (name: string): HTMLElement => screen.getByRole("checkbox", { name });
const checked = (name: string): boolean => box(name).getAttribute("aria-checked") === "true";
const titles = (): (string | null)[] =>
  within(screen.getByRole("region", { name: "Metrics" }))
    .getAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent);

test("lists the metrics that can be on Home by area, with the ones on Home checked", async () => {
  show();
  const picker = await open();
  const sales = within(picker).getByRole("group", { name: "Sales" });
  expect(within(sales).getAllByRole("checkbox")).toHaveLength(4);
  const orders = within(picker).getByRole("group", { name: "Orders" });
  expect(within(orders).getAllByRole("checkbox")).toHaveLength(2);
  expect(within(picker).getAllByRole("checkbox")).toHaveLength(6);
  // A metric with no date and a target can't be on Home.
  expect(screen.queryByRole("checkbox", { name: "Customers" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "Revenue target" })).toBeNull();
  expect(checked("Net revenue")).toBe(true);
  expect(checked("Orders")).toBe(true);
  expect(checked("Discounts")).toBe(false);
  expect(picker.textContent).toContain("2 of 8 chosen");
});

/** Home after a change that chooses metrics, as home.set returns it. */
const chosenHome = async ({ metrics }: HomeChange): Promise<HomeMetrics> =>
  Promise.resolve({ ...HOME, metrics: tiles(...(metrics ?? [])), chosen: true });

test("saves the choice in the order it was made, and shows it on Home", async () => {
  const set = vi.fn<Api["setHome"]>(chosenHome);
  show({ setHome: set });
  await open();
  fireEvent.click(box("Net revenue"));
  fireEvent.click(box("Return rate"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(titles()).toEqual(["Orders", "Return rate"]);
  });
  // The days didn't change, so only the metrics were sent.
  expect(set).toHaveBeenCalledWith({ metrics: ["orders.count", "sales.return_rate"] });
  // The picker closed.
  expect(screen.queryByRole("heading", { name: "Choose up to 8 metrics" })).toBeNull();
});

test("shows what Dipper's chat chose after a choice saved here", async () => {
  let home: HomeMetrics = HOME;
  show({
    listHomeMetrics: async () => Promise.resolve(home),
    setHome: async (change) => {
      home = await chosenHome(change);
      return home;
    },
  });
  await open();
  fireEvent.click(box("Net revenue"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(titles()).toEqual(["Orders"]);
  });
  // The agent sets them with home.set, and the page reads them again.
  home = { ...HOME, metrics: tiles("sales.discounts", "orders.count"), chosen: true };
  act(reportWrote);
  await waitFor(() => {
    expect(titles()).toEqual(["Discounts", "Orders"]);
  });
});

test("shows Dipper's chat putting back the metrics a choice saved here replaced", async () => {
  let home: HomeMetrics = HOME;
  show({
    listHomeMetrics: async () => Promise.resolve(home),
    setHome: async (change) => {
      home = await chosenHome(change);
      return home;
    },
  });
  await open();
  fireEvent.click(box("Net revenue"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(titles()).toEqual(["Orders"]);
  });
  // The agent puts back what Home had, so the list read again equals the one read first.
  home = { ...HOME };
  act(reportWrote);
  await waitFor(() => {
    expect(titles()).toEqual(["Net revenue", "Orders"]);
  });
});

test("saves eight metrics in order and blocks a ninth", async () => {
  const extra = [
    dated("orders.units", "Units sold"),
    dated("sales.refunds", "Refunds"),
    dated("orders.shipping", "Shipping"),
  ];
  show({
    listMetrics: async () => Promise.resolve({ ...ALL, metrics: [...ALL.metrics, ...extra] }),
    setHome: async ({ metrics }) =>
      Promise.resolve({
        ...HOME,
        chosen: true,
        metrics: tiles(...(metrics ?? [])).map((tile) => ({
          ...tile,
          title: extra.find(({ name }) => name === tile.name)?.title ?? tile.title,
        })),
      }),
  });
  const picker = await open();
  const added = [
    "Discounts",
    "Return rate",
    "Gross sales",
    "Average order value",
    "Units sold",
    "Refunds",
  ];
  for (const name of added) {
    fireEvent.click(box(name));
  }
  expect(picker.textContent).toContain("8 of 8 chosen");
  expect(box("Shipping").hasAttribute("disabled")).toBe(true);
  expect(box("Orders").hasAttribute("disabled")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(titles()).toEqual(["Net revenue", "Orders", ...added]);
  });
});

test("can't save an empty choice", async () => {
  show();
  const picker = await open();
  fireEvent.click(box("Net revenue"));
  fireEvent.click(box("Orders"));
  expect(picker.textContent).toContain("0 of 8 chosen");
  expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
});

test("can't save a choice that is the same as what Home shows", async () => {
  show();
  await open();
  expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  // The default is in use, so there is no choice to drop.
  expect(screen.getByRole("button", { name: "Use default" }).hasAttribute("disabled")).toBe(true);
});

test("drops a chosen metric that is no longer offered, so it doesn't count toward the limit", async () => {
  const set = vi.fn<Api["setHome"]>(chosenHome);
  show({
    listHomeMetrics: async () =>
      Promise.resolve({ ...HOME, metrics: tiles("orders.count", "margins.gross_margin") }),
    setHome: set,
  });
  const picker = await open();
  expect(picker.textContent).toContain("1 of 8 chosen");
  fireEvent.click(box("Discounts"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(set).toHaveBeenCalledWith({ metrics: ["orders.count", "sales.discounts"] });
  });
});

test("goes back to the workspace's metrics", async () => {
  const reset = vi.fn<Api["setHome"]>(async () => Promise.resolve(HOME));
  show({
    listHomeMetrics: async () =>
      Promise.resolve({ ...HOME, metrics: tiles("sales.discounts"), chosen: true }),
    setHome: reset,
  });
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Use default" }));
  await waitFor(() => {
    expect(titles()).toEqual(["Net revenue", "Orders"]);
  });
  // The days are the default already, so only the metrics go back.
  expect(reset).toHaveBeenCalledExactlyOnceWith({ metrics: null });
});

test("says why a choice wasn't saved, and keeps the picker open", async () => {
  show({ setHome: failing("sales.discounts can't be on your Home.") });
  await open();
  fireEvent.click(box("Discounts"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "sales.discounts can't be on your Home.",
  );
  expect(checked("Discounts")).toBe(true);
  expect(titles()).toEqual(["Net revenue", "Orders"]);
});

test("offers the button where Home has no metrics, and none where a choice can't be kept", async () => {
  show({ listHomeMetrics: async () => Promise.resolve({ ...HOME, metrics: [] }) });
  expect((await screen.findByRole("note")).textContent).toContain("Choose up to 8");
  expect(screen.getByRole("button", { name: "Choose metrics" })).toBeTruthy();
  cleanup();
  show({ listHomeMetrics: async () => Promise.resolve({ ...HOME, canChoose: false }) });
  await screen.findByText("Last 7 completed days");
  expect(screen.queryByRole("button", { name: "Choose metrics" })).toBeNull();
});

/** Home over the 2 completed weeks before this one, with this week's Monday and Tuesday. */
const WEEKS: HomeMetrics = {
  ...HOME,
  period: {
    current: { first: "2026-11-02", last: "2026-11-17" },
    previous: { first: "2026-10-12", last: "2026-10-27" },
  },
  range: { unit: "week", count: 2, current: true },
  inProgress: {
    unit: "week",
    days: { first: "2026-11-16", last: "2026-11-17" },
    compared: { first: "2026-10-26", last: "2026-10-27" },
  },
};

const pick = (name: string, value: string): void => {
  pickChoice(screen.getByRole("combobox", { name }), value);
};

test("saves weeks with the current one so far, and marks it as in progress on Home", async () => {
  const setRange = vi.fn<Api["setHome"]>(async () => Promise.resolve(WEEKS));
  show({ setHome: setRange });
  await open();
  // Until weeks or months are picked there is no number of them, and no current one to include.
  expect(screen.queryByRole("checkbox", { name: /Include this/ })).toBeNull();
  pick("Period", "Weeks");
  pick("Completed weeks", "Last 2");
  expect(checked("Include this week so far")).toBe(false);
  fireEvent.click(box("Include this week so far"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Last 2 weeks and this week so far");
  // The metrics didn't change, so only the days were sent.
  expect(setRange).toHaveBeenCalledWith({ range: { unit: "week", count: 2, current: true } });
  const region = screen.getByRole("region", { name: "Metrics" });
  expect(
    within(region).getByText(
      "This week is in progress: Nov 16 – 17, 2026 so far, compared with Oct 26 – 27, 2026.",
    ),
  ).toBeTruthy();
  expect(region.textContent).toContain("vs. previous period, Oct 12 – 27, 2026");
  expect(within(region).getAllByText("In progress")).toHaveLength(2);
});

test("saves changed metrics and changed days together", async () => {
  const months: HomeMetrics["range"] = { unit: "month", count: 4, current: false };
  const set = vi.fn<Api["setHome"]>(async (change) => ({
    ...(await chosenHome(change)),
    ...(change.range === null ? {} : { range: change.range }),
  }));
  show({ setHome: set });
  await open();
  fireEvent.click(box("Net revenue"));
  pick("Period", "Months");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Last 4 completed months");
  // One change carries both.
  expect(set).toHaveBeenCalledExactlyOnceWith({ metrics: ["orders.count"], range: months });
  expect(titles()).toEqual(["Orders"]);
  expect(screen.queryByText("In progress")).toBeNull();
});

test("goes back to the last 7 completed days, from the picker's own list or with Use default", async () => {
  const resetRange = vi.fn<Api["setHome"]>(async () => Promise.resolve(HOME));
  show({ listHomeMetrics: async () => Promise.resolve(WEEKS), setHome: resetRange });
  await screen.findByText("Last 2 weeks and this week so far");
  await open();
  expect(checked("Include this week so far")).toBe(true);
  pick("Period", "Last 7 completed days");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Last 7 completed days");
  expect(resetRange).toHaveBeenCalledExactlyOnceWith({ range: null });
  cleanup();
  show({ listHomeMetrics: async () => Promise.resolve(WEEKS), setHome: resetRange });
  await open();
  // The metrics are the workspace's already, so only the days go back.
  fireEvent.click(screen.getByRole("button", { name: "Use default" }));
  await screen.findByText("Last 7 completed days");
  expect(resetRange).toHaveBeenCalledTimes(2);
  expect(resetRange).toHaveBeenLastCalledWith({ range: null });
});

test("goes back to the workspace's metrics and the last 7 completed days in one change", async () => {
  const reset = vi.fn<Api["setHome"]>(async () => Promise.resolve(HOME));
  show({
    listHomeMetrics: async () =>
      Promise.resolve({ ...WEEKS, metrics: tiles("sales.discounts"), chosen: true }),
    setHome: reset,
  });
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Use default" }));
  await screen.findByText("Last 7 completed days");
  expect(reset).toHaveBeenCalledExactlyOnceWith({ metrics: null, range: null });
});
