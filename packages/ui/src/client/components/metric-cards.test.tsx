// A metric's name in an app opens the same card as in the chat (concept/chat.md#metric-definitions):
// on a KPI's title and a table's header, on hover, with no underline.
import type { App, DatasetResult, Metric } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { MetricsProvider, metricsByName } from "./metric-card.tsx";
import { fakeApi, THEME } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";

beforeEach(() => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
});

const ORDERS: Metric = {
  name: "orders.count",
  title: "Orders",
  description: "Orders placed, without cancelled ones.",
  apps: [],
  aliases: [],
  icon: "hash",
  targets: [],
  splitBy: [],
};

const app: App = {
  id: "sales",
  title: "Sales",
  datasets: { by_channel: { measures: ["orders.count"], dimensions: ["orders.channel"] } },
  layout: [
    {
      id: "kpi",
      type: "kpi",
      at: { x: 0, y: 0, w: 6, h: 8 },
      dataset: "by_channel",
      field: "orders.count",
    },
    { id: "table", type: "table", at: { x: 6, y: 0, w: 6, h: 8 }, dataset: "by_channel" },
  ],
};

const result: DatasetResult = {
  columns: [
    { name: "orders.channel", title: "Channel", type: "string" },
    { name: "orders.count", title: "Orders", type: "number" },
  ],
  current: {
    dates: null,
    rows: [{ "orders.channel": "web", "orders.count": 3 }],
    truncated: false,
  },
  comparison: null,
  note: null,
};

async function show(metrics: readonly Metric[]): Promise<HTMLElement> {
  const api = fakeApi({ runDataset: async () => Promise.resolve(result) });
  const { container } = render(
    <MetricsProvider value={metricsByName(metrics)}>
      <AppView app={app} theme={THEME} weekStart="monday" timezone="America/New_York" api={api} />
    </MetricsProvider>,
  );
  await screen.findByRole("columnheader", { name: "Orders" });
  return container;
}

function part(container: HTMLElement, id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[data-component="${id}"]`);
  if (element === null) {
    throw new Error(`No component ${id}.`);
  }
  return element;
}

it("opens the metric's card from a KPI's title", async () => {
  const kpi = part(await show([ORDERS]), "kpi");
  const title = within(kpi).getByRole("button", { name: "Orders" });
  expect(title.className).not.toContain("underline");
  fireEvent.pointerEnter(title, { pointerType: "mouse" });
  expect(await screen.findByText("Orders placed, without cancelled ones.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open in Metrics" })).toBeTruthy();
});

it("opens the card from a table's header, which still sorts on a click", async () => {
  const table = part(await show([ORDERS]), "table");
  const header = within(table).getByRole("columnheader", { name: "Orders" });
  const button = within(header).getByRole("button");
  fireEvent.pointerEnter(button, { pointerType: "mouse" });
  expect(await screen.findByText("Orders placed, without cancelled ones.")).toBeTruthy();
  fireEvent.click(button);
  expect(header.getAttribute("aria-sort")).not.toBeNull();
  // A dimension has no card.
  const channel = within(table).getByRole("columnheader", { name: "Channel" });
  expect(within(channel).getByRole("button").dataset["metric"]).toBeUndefined();
});

it("leaves names as they were where the metric isn't one the person can query", async () => {
  const kpi = part(await show([]), "kpi");
  expect(within(kpi).queryByRole("button", { name: "Orders" })).toBeNull();
  expect(within(kpi).getByRole("heading", { name: "Orders" })).toBeTruthy();
});
