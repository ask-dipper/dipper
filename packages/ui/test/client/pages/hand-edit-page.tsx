// The app the hand-edit tests open (concept/apps.md#hand-edits): a KPI, a bar chart of two
// measures, a table that shows every column, a note, and a section, over a fake API. The page has no layout in the
// tests, so every Edit menu docks: no card has room beside it.
import { App, type DatasetResult } from "@dipper/core/browser";
import { fireEvent, screen } from "@testing-library/react";
import { Value } from "typebox/value";
import { vi, type Mock } from "bun:test";
import type { Api } from "../../../src/client/api.ts";
import { draftView, liveApp } from "../fake-api.ts";
import { appPageApi } from "./app-page-fixtures.ts";

const APP = {
  id: "sales",
  title: "Weekly sales",
  datasets: {
    totals: { measures: ["orders.count"] },
    by_status: { measures: ["orders.count", "orders.total"], dimensions: ["orders.status"] },
  },
  layout: [
    {
      id: "orders",
      type: "kpi",
      title: "Orders",
      at: { x: 0, y: 0, w: 4, h: 8 },
      dataset: "totals",
      field: "orders.count",
    },
    {
      id: "trend",
      type: "bar",
      title: "By status",
      at: { x: 4, y: 0, w: 8, h: 12 },
      dataset: "by_status",
      x: "orders.status",
      y: ["orders.count", "orders.total"],
      labels: { "orders.total": "Sales" },
    },
    { id: "list", type: "table", at: { x: 0, y: 12, w: 12, h: 12 }, dataset: "by_status" },
    {
      id: "notes",
      type: "markdown",
      title: "Notes",
      at: { x: 0, y: 24, w: 12, h: 6 },
      text: "Counts each **paid** order.",
    },
    { id: "more", type: "section", title: "More", at: { x: 0, y: 30, w: 12, h: 3 } },
  ],
} satisfies App;

const RESULT: DatasetResult = {
  columns: [
    { name: "orders.status", title: "Orders Status", shortTitle: "Status", type: "string" },
    { name: "orders.count", title: "Orders Count", shortTitle: "Count", type: "number" },
    { name: "orders.total", title: "Orders Total", shortTitle: "Total", type: "number" },
  ],
  current: {
    dates: null,
    rows: [{ "orders.status": "paid", "orders.count": 3, "orders.total": 120 }],
    truncated: false,
  },
  comparison: null,
  note: null,
};

/** The app with one component's fields changed. */
export function withFields(id: string, fields: Readonly<Record<string, unknown>>): App {
  const layout = APP.layout.map((component) =>
    component.id === id ? { ...component, ...fields } : component,
  );
  return Value.Parse(App, { ...APP, layout });
}

/** The ops the page sends, each answered with the draft of the app. */
export const sentOps = (app: App = APP): Mock<Api["editApp"]> =>
  vi.fn(async () => Promise.resolve(draftView(app, { version: 1 })));

export function pageApi(commands: Partial<Api> = {}, app: App = APP): Api {
  return appPageApi(liveApp(app, { edit: true }), {
    runDataset: async () => Promise.resolve(RESULT),
    editApp: async () => Promise.resolve(draftView(APP, { version: 1, changed: ["orders"] })),
    ...commands,
  });
}

/** Turns editing on, once the page has opened. */
export async function startEditing(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
}

/** Opens a card's Edit menu, and finds it. */
export async function menuOf(card: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `Edit ${card}` }));
  return screen.findByRole("complementary", { name: `Edit ${card}` });
}
