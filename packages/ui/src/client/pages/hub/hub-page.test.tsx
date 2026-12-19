import { inputsToSearch, type App, type DatasetResult, type LiveHub } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { Api } from "../../api.ts";
import {
  failing,
  fakeApi,
  liveApp,
  never,
  THEME,
  CALENDAR,
} from "../../../../test/client/fake-api.ts";
import { TopBarSlotProvider } from "../../shell/slot.tsx";
import { HubPage } from "./hub-page.tsx";

const CAN = { edit: false };

const SALES: App = {
  id: "sales",
  title: "Weekly sales",
  inputs: {
    period: { type: "date_range", default: { operator: "in_last", count: 4, unit: "week" } },
    top_orders: { type: "number", default: 10 },
  },
  datasets: { orders: { measures: ["orders.count"] } },
  layout: [],
};

const HUB: LiveHub = {
  id: "growth",
  title: "Growth",
  filters: {
    range: { type: "date_range", default: { operator: "in_last", count: 8, unit: "week" } },
    region: { type: "select", label: "Sales region", options: ["North", "South"] },
  },
  tabs: [
    { app: "sales", title: "Weekly sales", inputs: { range: "period" }, unbound: ["region"] },
    { app: "ads", title: "Ads", inputs: { range: "period", region: "region" }, unbound: [] },
  ],
  can: CAN,
};

function pageApi(hub: LiveHub, commands: Partial<Api> = {}): Api {
  return fakeApi({
    getHub: async () => Promise.resolve(hub),
    getApp: async () => Promise.resolve(liveApp(SALES)),
    theme: async () => Promise.resolve(THEME),
    calendar: async () => Promise.resolve(CALENDAR),
    listPins: async () => Promise.resolve([]),
    recentApps: async () => Promise.resolve([]),
    runDataset: never,
    ...commands,
  });
}

function show(api: Api, app?: string) {
  const slot = document.createElement("div");
  document.body.append(slot);
  const page = render(
    <TopBarSlotProvider value={slot}>
      <HubPage hub="growth" app={app} api={api} />
    </TopBarSlotProvider>,
  );
  return { ...page, slot };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/hubs/growth?region=North&top_orders=5");
});
afterEach(() => {
  // React must unmount before the body empties, or it removes nodes that are gone.
  cleanup();
  document.body.innerHTML = "";
});

const marketApp: App = {
  ...SALES,
  inputs: {
    market: {
      type: "select",
      options: ["North", "South"],
      rule: { op: "notEquals", args: ["North"] },
    },
  },
  datasets: {
    orders: {
      measures: ["orders.count"],
      filters: [{ member: "orders.country", operator: "equals", values: ["$market"] }],
    },
  },
  layout: [
    {
      id: "orders",
      type: "kpi",
      dataset: "orders",
      at: { x: 0, y: 0, w: 6, h: 8 },
      field: "orders.count",
    },
  ],
};
const unboundHub: LiveHub = {
  ...HUB,
  tabs: [{ app: "sales", title: "Weekly sales", inputs: {}, unbound: ["range", "region"] }],
};
const requiredMarket = {
  type: "select" as const,
  options: ["North", "South"],
  default: "North",
  required: true,
};
describe("a hub's page", () => {
  it("lets viewers change and reset an app-owned required filter but not clear it", async () => {
    window.history.replaceState(null, "", "/hubs/growth?market=South");
    const app = liveApp({ ...marketApp, inputs: { market: requiredMarket } });
    const runDataset = vi.fn<Api["runDataset"]>(never);
    show(pageApi(unboundHub, { runDataset, getApp: async () => Promise.resolve(app) }));
    fireEvent.click(await screen.findByRole("button", { name: "Market, South" }));
    expect(runDataset.mock.calls[0]?.[2]).toEqual({ market: "South" });
    expect(screen.queryByText("Clear")).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: "North" }));
    fireEvent.click(screen.getByText("Apply"));
    await waitFor(() => {
      expect(runDataset.mock.calls.at(-1)?.[2]).toEqual({ market: "North" });
    });
    fireEvent.click(screen.getByRole("button", { name: "Market, North" }));
    fireEvent.click(screen.getByText("Reset to default"));
    fireEvent.click(screen.getByText("Apply"));
    await waitFor(() => {
      expect(runDataset.mock.calls.at(-1)?.[2]).toEqual({});
    });
    expect(window.location.search).toBe("");
    expect(screen.getByRole("button", { name: "Market, North" })).toBeTruthy();
  });
  it.each([
    { locked: true, shared: false },
    { locked: true, shared: true },
    { locked: false, shared: true },
  ])(
    "respects locks and accepts a valid shared choice on a required input (%o)",
    async ({ locked, shared }) => {
      window.history.replaceState(
        null,
        "",
        !shared ? "/hubs/growth?market=South" : "/hubs/growth?region=South",
      );
      const app = liveApp({
        ...marketApp,
        inputs: { market: { ...requiredMarket, required: !locked, locked } },
      });
      const hub: LiveHub = !shared
        ? unboundHub
        : {
            ...HUB,
            tabs: [
              {
                app: "sales",
                title: "Weekly sales",
                inputs: { region: "market" },
                unbound: ["range"],
              },
            ],
          };
      const orders = Promise.withResolvers<DatasetResult>();
      const runDataset = vi.fn<Api["runDataset"]>(async () => orders.promise);
      const { container } = show(
        pageApi(hub, { runDataset, getApp: async () => Promise.resolve(app) }),
      );
      await waitFor(() => {
        expect(runDataset).toHaveBeenCalled();
      });
      expect(runDataset.mock.calls[0]?.[2]).toEqual(locked ? {} : { market: "South" });
      const choice = screen.queryByRole("button", { name: /^(Market|Sales region)/ });
      expect(choice?.getAttribute("aria-label")).toBe(locked ? undefined : "Sales region, South");
      expect(screen.queryByText("North") !== null).toBe(locked);
      expect(screen.queryByText(/older filter choice/) !== null).toBe(!shared);
      expect(container.querySelector("[data-ready]")).toBeNull();
      orders.resolve({
        columns: [{ name: "orders.count", title: "Orders", type: "number" }],
        current: { dates: null, rows: [{ "orders.count": 42 }], truncated: false },
        comparison: null,
        note: null,
      });
      expect(await screen.findByText("42")).toBeTruthy();
      await waitFor(() => {
        expect(container.querySelector("[data-ready]")).not.toBeNull();
      });
    },
  );
  it("shows an app-owned rule instead of All, with Clear and Reset", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(never);
    show(
      pageApi(unboundHub, { runDataset, getApp: async () => Promise.resolve(liveApp(marketApp)) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Market, is not North" }));
    expect(screen.getByLabelText("Filter operator")).toHaveProperty("value", "notEquals");
    expect(screen.queryByText(/Applies to 0/)).toBeNull();
    fireEvent.click(screen.getByText("Clear"));
    fireEvent.click(screen.getByText("Apply"));
    fireEvent.click(await screen.findByRole("button", { name: "Market, All" }));
    await waitFor(() => {
      expect(runDataset.mock.calls.at(-1)?.[2]).toEqual({ market: null });
    });
    fireEvent.click(screen.getByText("Reset to default"));
    fireEvent.click(screen.getByText("Apply"));
    expect(await screen.findByRole("button", { name: "Market, is not North" })).toBeTruthy();
    await waitFor(() => {
      expect(runDataset.mock.calls.at(-1)?.[2]).toEqual({});
    });
  });
  it.each([true, false])(
    "checks a renamed hub rule against the actual binding (grouped=%s)",
    async (grouped) => {
      const hub: LiveHub = {
        ...HUB,
        tabs: [
          { app: "sales", title: "Weekly sales", inputs: { region: "market" }, unbound: ["range"] },
        ],
      };
      const region = { op: "equals", args: ["North"] };
      const params = inputsToSearch({ inputs: hub.filters ?? {} }, { region });
      window.history.replaceState(null, "", `/hubs/growth?${params.toString()}`);
      const leaf = { member: "orders.country", operator: "equals" as const, values: ["$market"] };
      const app = liveApp({
        ...marketApp,
        inputs: { market: { type: "select", options: ["North", "South"] } },
        datasets: {
          orders: {
            measures: ["orders.count"],
            filters: grouped ? [{ or: [leaf, { ...leaf, values: ["South"] }] }] : [leaf],
          },
        },
      });
      const runDataset = vi.fn<Api["runDataset"]>(never);
      show(pageApi(hub, { runDataset, getApp: async () => Promise.resolve(app) }));
      await waitFor(() => {
        expect(runDataset).toHaveBeenCalled();
      });
      expect(runDataset.mock.calls[0]?.[2]).toEqual({ market: grouped ? null : region });
      expect(screen.queryByText(/older filter choice/) !== null).toBe(grouped);
      expect(screen.queryByRole("button", { name: "Sales region, is North" }) !== null).toBe(
        !grouped,
      );
    },
  );
  it("links to a full-page spreadsheet instead of drawing an empty dashboard", async () => {
    const app = liveApp({
      id: "sales",
      title: "Sales plan",
      layout: [],
      workbook: {
        version: 1,
        revision: 4,
        sheets: [{ id: "forecast", name: "Forecast", kind: "sheet", cells: {} }],
      },
    });
    show(pageApi(HUB, { getApp: async () => Promise.resolve(app) }));
    const open = await screen.findByRole("link", { name: "Open Sales plan" });
    expect(open.getAttribute("href")).toBe("/apps/sales");
  });

  it("names the hub and links its tabs with only the shared filters", async () => {
    const { slot } = show(pageApi(HUB));
    expect(await within(slot).findByText("Growth")).toBeDefined();
    const tabs = within(await screen.findByRole("navigation", { name: "Apps in this hub" }));
    expect(tabs.getByRole("link", { name: "Weekly sales" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const ads = tabs.getByRole("link", { name: "Ads" });
    expect(ads.getAttribute("aria-current")).toBeNull();
    // Switching tabs carries the shared filter but leaves this app's own input behind.
    expect(ads.getAttribute("href")).toBe("/hubs/growth/ads?region=North");
  });

  it("shows the filters by name and runs the dataset with only the ones that apply", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(never);
    const cell = { id: "orders", type: "kpi" as const, dataset: "orders" };
    const app = liveApp({
      ...SALES,
      layout: [{ ...cell, at: { x: 0, y: 0, w: 6, h: 8 }, field: "orders.count" }],
    });
    show(pageApi(HUB, { runDataset, getApp: async () => Promise.resolve(app) }));
    expect(await screen.findByText("Sales region doesn’t apply to this tab.")).toBeDefined();
    expect(screen.getByRole("button", { name: /^Dates: Last 8 weeks/ })).toBeDefined();
    expect(screen.getByRole("spinbutton", { name: "Top orders" })).toHaveProperty("value", "5");
    await waitFor(() => {
      expect(runDataset).toHaveBeenCalled();
    });
    expect(runDataset.mock.calls[0]?.[2]).toEqual({
      period: { operator: "in_last", count: 8, unit: "week" },
      top_orders: 5,
    });
  });

  it("looks the same for a hidden hub and a missing one", async () => {
    show(pageApi(HUB, { getHub: failing("There is no hub growth.", "not_found") }));
    expect(await screen.findByRole("link", { name: "Go to Apps" })).toBeDefined();
  });

  it("can't open an app that isn't one of the hub's tabs", async () => {
    show(pageApi(HUB), "margins");
    expect(await screen.findByRole("link", { name: "Go to Apps" })).toBeDefined();
  });
});
