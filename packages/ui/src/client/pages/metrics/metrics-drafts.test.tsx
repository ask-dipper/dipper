// @vitest-environment happy-dom
// The metrics' drafts on the Metrics page (concept/interface.md#drafts-in-the-app).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { ApiError, type Api } from "../../api.ts";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import {
  BIG_ORDERS_DRAFT,
  BIG_ORDERS_PREVIEW,
  ORDERS_COUNT_DRAFT,
} from "../../../../stories/sample-metric-drafts.ts";
import { ACME_METRICS, ACME_TERMS } from "../../../../stories/sample-metrics.ts";
import { MetricsPage } from "./metrics.tsx";

const DEVELOPER = { ...ACME_METRICS, can: { ...ACME_METRICS.can, addMetric: true } };
const SUMMARY =
  'Adds the metric "Big orders" to orders, for everyone to query. Orders worth over $200, less those cancelled since.';

function developer(commands: Partial<Api> = {}): Api {
  return fakeApi({
    listMetrics: async () => Promise.resolve(DEVELOPER),
    listTerms: async () => Promise.resolve(ACME_TERMS),
    listKeptDrafts: async () => Promise.resolve([BIG_ORDERS_DRAFT, ORDERS_COUNT_DRAFT]),
    previewMetricDraft: async () => Promise.resolve(BIG_ORDERS_PREVIEW),
    keptDraftSummary: async () => Promise.resolve(SUMMARY),
    calendar: async () => Promise.resolve(CALENDAR),
    ...commands,
  });
}

const orders = async () =>
  within(await screen.findByRole("list", { name: "Orders" }, { timeout: 2000 }));
const draftRow = async (title: RegExp) =>
  (await orders()).findByRole("button", { name: new RegExp(`${title.source}.*Draft`) });
const openBigOrders = async () => {
  fireEvent.click(await draftRow(/Big orders/));
  return within(await screen.findByRole("region", { name: "Draft: Big orders" }));
};

beforeEach(() => {
  window.history.replaceState(null, "", "/metrics");
});

test("shows each metric draft in its cube's group, for the people who may publish it", async () => {
  render(<MetricsPage api={developer()} />);
  expect((await draftRow(/Big orders/)).textContent).toContain("New metric");
  expect((await draftRow(/Orders/)).textContent).toContain("Changes the published metric");
});

test("shows draft rows when there are no published metrics", async () => {
  const api = developer({
    listMetrics: async () => Promise.resolve({ ...DEVELOPER, metrics: [] }),
  });
  render(<MetricsPage api={api} />);
  const row = await screen.findByRole("button", { name: /Big orders.*Draft/ });
  fireEvent.click(row);
  expect(await screen.findByRole("region", { name: "Draft: Big orders" })).toBeDefined();
});

test("keeps drafts visible when a search matches no published metric", async () => {
  render(<MetricsPage api={developer()} />);
  await draftRow(/Big orders/);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search metrics" }), {
    target: { value: "Big orders" },
  });
  const row = screen.getByRole("button", { name: /Big orders.*Draft/ });
  fireEvent.click(row);
  expect(await screen.findByRole("region", { name: "Draft: Big orders" })).toBeDefined();
});

test("reads no drafts for someone who may not publish them", async () => {
  const listKeptDrafts = vi.fn(async () => Promise.resolve([BIG_ORDERS_DRAFT]));
  render(
    <MetricsPage
      api={developer({ listMetrics: async () => Promise.resolve(ACME_METRICS), listKeptDrafts })}
    />,
  );
  expect(await orders()).toBeDefined();
  expect(screen.queryByText("Big orders")).toBeNull();
  expect(listKeptDrafts).not.toHaveBeenCalled();
});

test("opens a draft to its preview and who last changed it", async () => {
  render(<MetricsPage api={developer()} />);
  const opened = await openBigOrders();
  expect(opened.getByText("New metric in Orders")).toBeDefined();
  expect(opened.getByText(/Last changed by omar@acme.com/)).toBeDefined();
  expect(await opened.findByRole("region", { name: "Draft metric: Big orders" })).toBeDefined();
  expect(opened.getByText("50")).toBeDefined();
});

test("asks in Dipper's words before a publish, and sends the version the preview showed", async () => {
  const publishKeptDraft = vi.fn(async () => Promise.resolve());
  const previewMetricDraft = vi.fn(async () =>
    Promise.resolve({ ...BIG_ORDERS_PREVIEW, version: 2 }),
  );
  render(<MetricsPage api={developer({ publishKeptDraft, previewMetricDraft })} />);
  const opened = await openBigOrders();
  fireEvent.click(await opened.findByRole("button", { name: "Publish" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText(`${SUMMARY} Takes effect straight away.`)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
  await waitFor(() => {
    expect(publishKeptDraft).toHaveBeenCalledWith({
      kind: "metric",
      name: "orders.big_orders",
      version: 2,
    });
  });
  expect(await screen.findByText("Published Big orders.")).toBeDefined();
});

test("shows a draft that changed since again instead of publishing it", async () => {
  const publishKeptDraft = vi.fn(async () =>
    Promise.reject(new ApiError("The draft changed since you read it.", { code: "conflict" })),
  );
  const previewMetricDraft = vi.fn(async () => Promise.resolve(BIG_ORDERS_PREVIEW));
  render(<MetricsPage api={developer({ publishKeptDraft, previewMetricDraft })} />);
  const opened = await openBigOrders();
  fireEvent.click(await opened.findByRole("button", { name: "Publish" }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Publish" }),
  );
  expect(await screen.findByText(/The draft changed since you opened it/)).toBeDefined();
  await waitFor(() => {
    expect(previewMetricDraft).toHaveBeenCalledTimes(2);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("asks before a discard, then closes the draft", async () => {
  const discardKeptDraft = vi.fn(async () => Promise.resolve());
  render(<MetricsPage api={developer({ discardKeptDraft })} />);
  const opened = await openBigOrders();
  await opened.findByRole("region", { name: "Draft metric: Big orders" });
  fireEvent.click(opened.getByRole("button", { name: "Discard" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/Nothing published changes/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Discard" }));
  await waitFor(() => {
    expect(discardKeptDraft).toHaveBeenCalledWith({
      kind: "metric",
      name: "orders.big_orders",
      version: 1,
    });
  });
  expect(await screen.findByText("Discarded the draft of Big orders.")).toBeDefined();
  expect(screen.queryByRole("region", { name: "Draft: Big orders" })).toBeNull();
});
