// What the app page's tests share: a KPI tile, a one-row result, and an Api that opens an app on
// its page. Each test lays out its own app.
import type { Component, DatasetResult, LiveApp } from "@dipper/core/browser";
import type { Api } from "../../../src/client/api.ts";
import { CALENDAR, fakeApi, THEME } from "../fake-api.ts";

type Kpi = Extract<Component, { type: "kpi" }>;

/** A KPI of the totals dataset's order count, at this place in the grid. */
export const kpiAt = (id: string, title: string, at: NonNullable<Kpi["at"]>): Kpi => ({
  id,
  type: "kpi",
  at,
  title,
  dataset: "totals",
  field: "orders.count",
});

/** Three orders. */
export const ONE_ROW_RESULT: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 3 }], truncated: false },
  comparison: null,
  note: null,
};

/** The commands the app's page starts with, for this app, unless `commands` says otherwise. */
export function appPageApi(app: LiveApp, commands: Partial<Api> = {}): Api {
  return fakeApi({
    getApp: async () => Promise.resolve(app),
    theme: async () => Promise.resolve(THEME),
    calendar: async () => Promise.resolve(CALENDAR),
    runDataset: async () => Promise.resolve(ONE_ROW_RESULT),
    listPins: async () => Promise.resolve([]),
    ...commands,
  });
}
