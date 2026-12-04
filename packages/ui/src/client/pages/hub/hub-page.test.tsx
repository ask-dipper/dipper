// @vitest-environment happy-dom
import type { App, LiveHub } from "@dipper/core/browser";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    top: { type: "number", default: 10 },
  },
  datasets: { orders: { measures: ["orders.count"] } },
  layout: [],
};

const HUB: LiveHub = {
  id: "growth",
  title: "Growth",
  filters: {
    range: { type: "date_range", default: { operator: "in_last", count: 8, unit: "week" } },
    region: { type: "select", options: ["North", "South"] },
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
  window.history.replaceState(null, "", "/hubs/growth?region=North&top=5");
});
afterEach(() => {
  // React must unmount before the body empties, or it removes nodes that are gone.
  cleanup();
  document.body.innerHTML = "";
});

describe("a hub's page", () => {
  it("names the hub and shows its apps as tabs, on the first", async () => {
    const { slot } = show(pageApi(HUB));
    expect(await within(slot).findByText("Growth")).toBeDefined();
    const tabs = within(await screen.findByRole("navigation", { name: "Apps in this hub" }));
    expect(tabs.getByRole("link", { name: "Weekly sales" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(tabs.getByRole("link", { name: "Ads" }).getAttribute("aria-current")).toBeNull();
  });

  it("keeps the hub's filter values in a tab's link, and drops the app's own", async () => {
    show(pageApi(HUB));
    const ads = await screen.findByRole("link", { name: "Ads" });
    expect(ads.getAttribute("href")).toBe("/hubs/growth/ads?region=North");
  });

  it("says which filters don't apply to the tab", async () => {
    show(pageApi(HUB));
    expect(await screen.findByText("Region doesn’t apply to this tab.")).toBeDefined();
  });

  it("runs the app's datasets with the hub's filter in place of the app's input", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(never);
    const cell = { id: "orders", type: "kpi" as const, dataset: "orders" };
    const app = liveApp({
      ...SALES,
      layout: [{ ...cell, at: { x: 0, y: 0, w: 6, h: 8 }, field: "orders.count" }],
    });
    show(pageApi(HUB, { runDataset, getApp: async () => Promise.resolve(app) }));
    await waitFor(() => {
      expect(runDataset).toHaveBeenCalled();
    });
    expect(runDataset.mock.calls[0]?.[2]).toEqual({
      period: { operator: "in_last", count: 8, unit: "week" },
      top: 5,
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
