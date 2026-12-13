import type { App, LiveHub } from "@dipper/core/browser";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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

describe("a hub's page", () => {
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
