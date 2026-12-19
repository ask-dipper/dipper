import type { App, DynamicSummary, DynamicSummaryResult } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import { pageOf } from "../../../../test/client/components/page.tsx";
import { draftView, liveApp } from "../../../../test/client/fake-api.ts";
import { kpiAt } from "../../../../test/client/pages/app-page-fixtures.ts";
import {
  menuOf,
  pageApi,
  sentOps,
  startEditing,
} from "../../../../test/client/pages/hand-edit-page.tsx";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import { ApiError, type Api } from "../../api.ts";
import { SummaryView } from "../../components/kinds/dynamic-summary.tsx";
import { PageProvider } from "../../page.ts";
import { AppPage } from "./app-page.tsx";

const summary: DynamicSummary = {
  type: "dynamic_summary",
  id: "brief",
  title: "Highlights",
  prompt: "How did orders change?",
  at: { x: 0, y: 0, w: 12, h: 10 },
};
const orders = kpiAt("orders", "Orders", { x: 0, y: 10, w: 12, h: 8 });
const app: App = {
  id: "sales",
  title: "Sales",
  datasets: { totals: { measures: ["orders.count"] } },
  inputs: { market: { type: "select", options: ["UK", "US"], default: "UK" } },
  layout: [summary, orders],
};
const result = { text: "**Three orders**", updatedAt: "2026-12-03T11:00:00Z" };
const read = () => vi.fn<Api["summary"]>(async () => Promise.resolve(result));

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("configures a new full-width summary before asking for any data or writing a draft", async () => {
  const before: App = { ...app, layout: [orders] };
  const editApp = sentOps(app).mockRejectedValueOnce(new ApiError("Could not add this summary."));
  const load = read();
  render(<AppPage id="sales" api={pageApi({ editApp, summary: load }, before)} />);
  await startEditing();
  fireEvent.click(screen.getByRole("button", { name: "Insert at row 0" }));
  fireEvent.click(await screen.findByRole("button", { name: "Dynamic summary" }));
  const apply = screen.getByRole("button", { name: "Apply and refresh" });
  expect(apply).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByLabelText("Prompt"), { target: { value: "Explain the change." } });
  pickChoice(screen.getByLabelText("Context"), "Selected components");
  fireEvent.click(screen.getByRole("checkbox", { name: "Orders" }));
  fireEvent.click(screen.getByLabelText("Include chart screenshots with data"));
  expect(editApp).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(apply);
  expect(editApp.mock.calls[0]?.[1]).toMatchObject({
    op: "component.add",
    at: { x: 0, y: 0, w: 12, h: 10 },
    component: {
      type: "dynamic_summary",
      prompt: "Explain the change.",
      screenshots: true,
      context: ["orders"],
    },
  });
  await screen.findByText("Could not add this summary.");
  expect(screen.getByLabelText("Prompt")).toHaveProperty("value", "Explain the change.");
  expect(screen.getByRole("checkbox", { name: "Orders" })).toHaveProperty("checked", true);
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await screen.findByText("Three orders");
  expect(screen.queryByLabelText("Prompt")).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0]?.[0]).toMatchObject({ app: "sales", component: "brief", draft: true });
});

it("keeps staged settings after a refused edit and closes only after a successful retry", async () => {
  const pending = Promise.withResolvers<ReturnType<typeof draftView>>();
  const editApp = sentOps(app).mockImplementationOnce(async () => pending.promise);
  const load = read();
  render(<AppPage id="sales" api={pageApi({ summary: load, editApp }, app)} />);
  await screen.findByText("Three orders");
  await startEditing();
  const menu = within(await menuOf("Highlights"));
  fireEvent.change(menu.getByLabelText("Prompt"), { target: { value: "Explain orders." } });
  fireEvent.click(menu.getByLabelText("Include chart screenshots with data"));
  const apply = menu.getByRole("button", { name: "Apply and refresh" });
  fireEvent.click(apply);
  expect(apply).toHaveProperty("disabled", true);
  pending.reject(new ApiError("The selected source is no longer available."));
  await screen.findByText("The selected source is no longer available.");
  expect(screen.getByLabelText("Prompt")).toHaveProperty("value", "Explain orders.");
  expect(menu.getByLabelText("Include chart screenshots with data")).toHaveProperty(
    "checked",
    true,
  );
  expect(load).toHaveBeenCalledTimes(1);
  expect(apply).toHaveProperty("disabled", false);
  fireEvent.click(apply);
  await waitFor(() => {
    expect(screen.queryByLabelText("Prompt")).toBeNull();
  });
  expect(editApp).toHaveBeenCalledTimes(2);
  expect(editApp.mock.calls[1]?.[1]).toEqual(editApp.mock.calls[0]?.[1]);
});

it("lists the same automatic titles as the cards and tells duplicate names apart", async () => {
  const { title: _title, ...unnamed } = orders;
  const other = { ...unnamed, id: "second", at: { x: 0, y: 18, w: 12, h: 8 } };
  const api = pageApi({ summary: read() }, { ...app, layout: [summary, unnamed, other] });
  render(<AppPage id="sales" api={api} />);
  await startEditing();
  const menu = within(await menuOf("Highlights"));
  pickChoice(menu.getByLabelText("Context"), "Selected components");
  expect(menu.getByRole("checkbox", { name: "Count · KPI 1" })).toBeDefined();
  expect(menu.getByRole("checkbox", { name: "Count · KPI 2" })).toBeDefined();
  expect(menu.queryByRole("checkbox", { name: "Highlights" })).toBeNull();
});

it("uses one draft change for prompt, interval, workspace time and fixed app filter", async () => {
  const editApp = sentOps(app);
  render(<AppPage id="sales" api={pageApi({ summary: read(), editApp }, app)} />);
  await startEditing();
  const menu = within(await menuOf("Highlights"));
  fireEvent.change(menu.getByLabelText("Prompt"), { target: { value: "Explain orders." } });
  pickChoice(menu.getByLabelText("Refresh"), "At intervals");
  fireEvent.change(menu.getByLabelText("Interval"), { target: { value: "1" } });
  pickChoice(menu.getByLabelText("Interval unit"), "day");
  expect(menu.getByText(/Workspace time/)).toBeDefined();
  pickChoice(menu.getByLabelText("Hour"), "07");
  pickChoice(menu.getByLabelText("Minute"), "30");
  pickChoice(menu.getByLabelText("Market for summary"), "Fixed value");
  fireEvent.keyDown(menu.getByLabelText("Market"), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "US" }));
  expect(editApp).not.toHaveBeenCalled();
  fireEvent.click(menu.getByRole("button", { name: "Apply and refresh" }));
  expect(editApp.mock.calls[0]?.[1]).toMatchObject({
    op: "component.update",
    id: "brief",
    set: {
      prompt: "Explain orders.",
      refresh: { kind: "interval", every: 1, unit: "days", time: "07:30" },
      fixed: { market: "US" },
    },
  });
});

it("keeps the answer while refreshing, marks it stale, and clears it on lost access", async () => {
  const next = Promise.withResolvers<DynamicSummaryResult>();
  const load = read()
    .mockResolvedValueOnce(result)
    .mockImplementationOnce(async () => next.promise)
    .mockRejectedValueOnce(new ApiError("No access.", { code: "restricted" }));
  render(<AppPage id="sales" api={pageApi({ summary: load }, app)} />);
  const answer = await screen.findByText("Three orders");
  expect(answer.closest("[data-summary-export]")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(load.mock.calls[1]?.[0]).toMatchObject({ refresh: true });
  expect(screen.getByText("Updating…")).toBeDefined();
  expect(screen.getByText("Three orders")).toBeDefined();
  next.resolve({ ...result, problem: "Try again later." });
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await screen.findByText("No access.");
  expect(screen.queryByText("Three orders")).toBeNull();
});

it("does not carry an answer across a change of filter", async () => {
  const load = read()
    .mockResolvedValueOnce(result)
    .mockImplementationOnce(async () => new Promise(() => undefined));
  render(<AppPage id="sales" api={pageApi({ summary: load }, app)} />);
  await screen.findByText("Three orders");
  fireEvent.click(screen.getByRole("button", { name: "Market, UK" }));
  fireEvent.click(await screen.findByRole("radio", { name: "US" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() => {
    expect(load.mock.calls[1]?.[0]).toMatchObject({ inputs: { market: "US" } });
  });
  expect(screen.queryByText("Three orders")).toBeNull();
});

it("polls automatic cards without forcing generation, but not manual cards", async () => {
  const load = read();
  const manual: DynamicSummary = { ...summary, id: "manual", refresh: { kind: "manual" } };
  const page = pageOf({ ...app, layout: [summary, manual, orders] }, {}, { summary: load });
  vi.useFakeTimers();
  try {
    await act(async () => {
      render(
        <PageProvider value={page}>
          <SummaryView component={summary} />
          <SummaryView component={manual} />
        </PageProvider>,
      );
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(load.mock.calls[2]?.[0]).toEqual({ app: "sales", component: "brief", inputs: {} });
  } finally {
    vi.useRealTimers();
  }
});

it("keeps fixed inputs stable and drops the previous answer when its prompt changes", async () => {
  const load = read()
    .mockResolvedValueOnce({
      ...result,
      text: "[Order change](https://example.com) ![graph](https://example.com/chart)",
    })
    .mockImplementationOnce(async () => new Promise(() => undefined));
  const component = { ...summary, fixed: { market: "UK" } };
  const page = pageOf(app, {}, { summary: load });
  const show = (prompt: string, market: string) => (
    <PageProvider value={{ ...page, inputs: { market } }}>
      <SummaryView component={{ ...component, prompt }} />
    </PageProvider>
  );
  const { container, rerender } = render(show("First", "US"));
  await screen.findByText(/Order change/);
  expect(container.querySelector("a,img")).toBeNull();
  rerender(show("First", "UK"));
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Order change/)).toBeDefined();
  rerender(show("Second", "UK"));
  expect(screen.queryByText(/Order change/)).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});

it("lays out the last paragraph of a saved briefing for export without a refresh", async () => {
  window.history.replaceState(null, "", "/apps/sales?summaryCached=1");
  const text = `${"Orders rose in the North.\n\n".repeat(30)}Check the South next.`;
  const load = read().mockResolvedValue({ ...result, text });
  const { container } = render(<AppPage id="sales" api={pageApi({ summary: load }, app)} />);
  const end = await screen.findByText("Check the South next.");
  expect(end.closest("[data-summary-export]")).not.toBeNull();
  expect(end.closest('[data-component="brief"]')).not.toBeNull();
  await waitFor(() => {
    expect(container.querySelector("[data-app][data-ready]")).not.toBeNull();
  });
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0]?.[0]).toMatchObject({ cachedOnly: true });
});

it("exports only a cached answer and marks an empty cache as drawn", async () => {
  window.history.replaceState(null, "", "/apps/sales?summaryCached=1&market=US");
  const load = read().mockResolvedValue({ text: null, updatedAt: null });
  const getDraft = vi.fn(async () => Promise.resolve(draftView({ ...app, title: "Draft" })));
  const getApp = async () =>
    Promise.resolve({
      ...liveApp(app, { edit: true }),
      draft: { version: 1, changes: 1, published: true, updatedAt: result.updatedAt },
    });
  const { container } = render(
    <AppPage id="sales" api={pageApi({ summary: load, getApp, getDraft }, app)} />,
  );
  await waitFor(() => {
    expect(container.querySelector("[data-ready]")).not.toBeNull();
  });
  expect(getDraft).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Sales" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Market, US" }).textContent).toContain("US");
  expect(load.mock.calls[0]?.[0]).toMatchObject({ cachedOnly: true, inputs: { market: "US" } });
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
});

it.each([false, true])("never runs a summary inside its own capture, draft=%s", async (draft) => {
  window.history.replaceState(
    null,
    "",
    `/apps/sales?summaryCapture=1&summaryCached=1${draft ? "&summaryDraft=1" : ""}`,
  );
  const load = read();
  const view = draftView({ ...app, layout: [summary, { ...orders, title: "Draft orders" }] });
  const getDraft = vi.fn(async () => Promise.resolve(view));
  const api = pageApi(
    {
      summary: load,
      getDraft,
      getApp: async () =>
        Promise.resolve({
          ...liveApp(app, { edit: true }),
          draft: { version: 1, changes: 1, updatedAt: view.updatedAt, published: true },
        }),
    },
    app,
  );
  const { container } = render(<AppPage id="sales" api={api} />);
  await waitFor(() => {
    expect(container.querySelector("[data-ready]")).not.toBeNull();
  });
  expect(container.querySelector('[data-component="orders"]')?.textContent).toContain(
    draft ? "Draft orders" : "Orders",
  );
  expect(container.querySelector('[data-component="brief"]')).toBeNull();
  expect(getDraft).toHaveBeenCalledTimes(draft ? 1 : 0);
  expect(load).not.toHaveBeenCalled();
});
