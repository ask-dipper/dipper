// Which metric the Metrics page shows in full as the address, the list and the toolbar change.
import type { Metric, MetricList } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import {
  ORDERS_COUNT_DRAFT,
  ORDERS_COUNT_PREVIEW,
} from "../../../../stories/sample-metric-drafts.ts";
import { ACME_METRICS } from "../../../../stories/sample-metrics.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import type { Api } from "../../api.ts";
import { navigate } from "../../navigation/router.tsx";
import { MetricsPage } from "./metrics.tsx";

const metric = (name: string, title: string, more: Partial<Metric> = {}): Metric => ({
  ...{ name, title, icon: "chart-line", description: `What ${title} means.` },
  ...{ aliases: [], targets: [], apps: [], splitBy: [] },
  ...more,
});
const ORDERS = metric("orders.count", "Orders");
const SALES = metric("sales.net_revenue", "Net revenue");
const HIDDEN = [
  metric("daily.sessions", "Daily sessions", { unlisted: true }),
  metric("daily.visitors", "Daily visitors", { unlisted: true }),
];

const can = { ...ACME_METRICS.can, editWording: true, draftMetric: true };

async function open(metrics: Metric[], more: Partial<Api> = {}): Promise<void> {
  const list: MetricList = { metrics, can };
  const api = sampleApi({
    listMetrics: async () => Promise.resolve(list),
    listKeptDrafts: async () => Promise.resolve([]),
    previewMetricDraft: async () => Promise.resolve(ORDERS_COUNT_PREVIEW),
    ...more,
  });
  render(<MetricsPage api={api} />);
  await screen.findByRole("heading", { name: "Metrics" });
}

const click = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};
/** The title of the metric or draft shown in full. */
const inFull = (title: string): boolean => screen.queryByRole("region", { name: title }) !== null;
const pressed = (name: string | RegExp): string | null =>
  screen.getByRole("button", { name }).getAttribute("aria-pressed");

beforeEach(() => {
  window.history.replaceState(null, "", "/metrics");
});

it("shows the metric the address names in place of an open draft", async () => {
  await open([ORDERS, SALES], {
    listKeptDrafts: async () => Promise.resolve([ORDERS_COUNT_DRAFT]),
  });
  fireEvent.click(await screen.findByRole("button", { name: /Draft.*Changes the published/ }));
  expect(inFull("Draft: Orders")).toBe(true);
  act(() => {
    navigate("/metrics#sales.net_revenue");
  });
  expect(inFull("Net revenue")).toBe(true);
  expect(inFull("Draft: Orders")).toBe(false);
});

it("keeps the unlisted metrics a link opened while the person picks among them", async () => {
  window.history.replaceState(null, "", "/metrics#daily.sessions");
  await open([ORDERS, SALES, ...HIDDEN]);
  expect(inFull("Daily sessions")).toBe(true);
  click(/^Daily visitors/);
  expect(inFull("Daily visitors")).toBe(true);
  expect(pressed(/^Show unlisted/)).toBe("true");
  click(/^Show unlisted/);
  expect(pressed(/^Show unlisted/)).toBe("false");
  expect(screen.queryByRole("button", { name: /^Daily visitors/ })).toBeNull();
  // A link to one shows them again.
  act(() => {
    navigate("/metrics#daily.sessions");
  });
  expect(inFull("Daily sessions")).toBe(true);
});

it("goes back to every area when the one picked has no metrics left to list", async () => {
  await open([ORDERS, SALES, ...HIDDEN]);
  click(/^Show unlisted/);
  fireEvent.click(
    within(screen.getByRole("group", { name: "Areas" })).getByRole("button", { name: "Daily" }),
  );
  expect(inFull("Daily sessions")).toBe(true);
  click(/^Show unlisted/);
  expect(screen.queryByText(/No metrics match/)).toBeNull();
  expect(pressed("All")).toBe("true");
  expect(inFull("Orders")).toBe(true);
});

it("stops saying two metrics share a title once one has another", async () => {
  const same = metric("returns.count", "Orders", { sharesTitleWith: [ORDERS.name] });
  await open([{ ...ORDERS, sharesTitleWith: [same.name] }, same], {
    setMetricWording: async ({ aliases, ...wording }) =>
      Promise.resolve({ ...wording, aliases: [...aliases], file: "orders.yml", warnings: [] }),
  });
  expect(screen.getByRole("note").textContent).toContain("is also titled “Orders”");
  click("Edit wording");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Orders placed" } });
  click("Save");
  await waitFor(() => {
    expect(inFull("Orders placed")).toBe(true);
  });
  expect(screen.queryByRole("note")).toBeNull();
  click(/^Orders ?What/);
  expect(screen.queryByRole("note")).toBeNull();
});

it("leaves an alias with a comma in it whole when only the title changes", async () => {
  const aliases = ["sales, net", "takings"];
  const setMetricWording = vi.fn<Api["setMetricWording"]>(async () => new Promise(() => undefined));
  await open([{ ...SALES, aliases }], { setMetricWording });
  click("Edit wording");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Net sales" } });
  click("Save");
  await waitFor(() => {
    expect(setMetricWording.mock.calls[0]?.[0]).toMatchObject({ title: "Net sales", aliases });
  });
});
