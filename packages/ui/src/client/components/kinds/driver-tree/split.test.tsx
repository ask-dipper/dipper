import type { App, DatasetResult } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../../../scripts/test/stubs.ts";
import type { Api } from "../../../api.ts";
import { fakeApi, THEME } from "../../../../../test/client/fake-api.ts";
import { AppView } from "../../../app-view/app-view.tsx";
import { PageChatProvider, type PageChat } from "../../../page-chat.ts";

const REV = "orders.net_revenue";
const DAY = "orders.ordered_at.day";

beforeEach(() => {
  cleanup();
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(700);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(1100);
});

function scalarResult(current: number, previous?: number): DatasetResult {
  return {
    columns: [{ name: REV, title: "Net revenue", type: "number", format: "currency" }],
    current: {
      dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
      rows: [{ [REV]: current }],
      truncated: false,
    },
    comparison:
      previous === undefined
        ? null
        : {
            compare: "previous_period",
            dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
            rows: [{ [REV]: previous }],
            truncated: false,
          },
    note: null,
  };
}

const SPARKLINE_RESULT: DatasetResult = {
  columns: [
    { name: DAY, title: "Ordered at", type: "time" },
    { name: REV, title: "Net revenue", type: "number", format: "currency" },
  ],
  current: {
    dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
    rows: [
      { [DAY]: "2026-11-01T00:00:00.000", [REV]: 120000 },
      { [DAY]: "2026-11-08T00:00:00.000", [REV]: 135000 },
      { [DAY]: "2026-11-15T00:00:00.000", [REV]: 142000 },
    ],
    truncated: false,
  },
  comparison: {
    compare: "previous_period",
    dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
    rows: [{ [REV]: 115000 }, { [REV]: 122000 }, { [REV]: 127800 }],
    truncated: false,
  },
  note: null,
};

function treeApp(): App {
  return {
    id: "revenue-tree",
    title: "Revenue Tree",
    inputs: {
      range: {
        type: "date_range",
        default: { operator: "in_last", count: 4, unit: "week", compare: "previous_period" },
      },
    },
    datasets: {
      rev: {
        measures: [REV],
        timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
        compare: true,
      },
      paid: {
        measures: [REV],
        timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
        compare: true,
      },
      organic: {
        measures: [REV],
        timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
        compare: true,
      },
    },
    layout: {
      fill: {
        id: "rev_tree",
        type: "driver_tree",
        root: {
          id: "net_rev",
          label: "Net revenue",
          dataset: "rev",
          field: REV,
          relation: "sum",
          sparkline: true,
          children: [
            { id: "paid", label: "Paid social", dataset: "paid", field: REV },
            { id: "organic", label: "Organic", dataset: "organic", field: REV },
          ],
        },
      },
    },
  };
}

describe("DriverTree live split by dimension", () => {
  it("splits lazily, preserves zoom, supports nested splits + sliced sparklines, and clears cleanly", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset, _inputs, opts) => {
      if (opts?.splitBy === "orders.sales_channel") {
        return Promise.resolve({
          columns: [
            { name: "orders.sales_channel", title: "Sales channel", type: "string" },
            { name: REV, title: "Net revenue", type: "number", format: "currency", aggType: "sum" },
          ],
          current: {
            dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
            rows: [
              { "orders.sales_channel": "web", [REV]: 100000 },
              { "orders.sales_channel": "pos", [REV]: 42000 },
            ],
            truncated: false,
          },
          comparison: {
            compare: "previous_period",
            dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
            rows: [
              { "orders.sales_channel": "web", [REV]: 90000 },
              { "orders.sales_channel": "pos", [REV]: 37800 },
            ],
            truncated: false,
          },
          note: null,
        });
      }
      if (opts?.splitBy === "products.product_type") {
        return Promise.resolve({
          columns: [
            { name: "products.product_type", title: "Product type", type: "string" },
            { name: REV, title: "Net revenue", type: "number", format: "currency", aggType: "sum" },
          ],
          current: {
            dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
            rows: [
              { "products.product_type": "Apparel", [REV]: 70000 },
              { "products.product_type": "Footwear", [REV]: 30000 },
            ],
            truncated: false,
          },
          comparison: null,
          note: null,
        });
      }
      if (opts?.sparkline === true && dataset === "rev") {
        return Promise.resolve(SPARKLINE_RESULT);
      }
      return Promise.resolve(
        scalarResult(dataset === "rev" ? 142000 : dataset === "paid" ? 82000 : 60000, 127800),
      );
    });

    const listSplitDimensions = vi.fn<Api["listSplitDimensions"]>(async () =>
      Promise.resolve({
        dimensions: [
          {
            name: "orders.sales_channel",
            title: "Sales channel",
            cube: "orders",
            cubeTitle: "Orders",
          },
          {
            name: "products.product_type",
            title: "Product type",
            cube: "products",
            cubeTitle: "Products",
          },
        ],
      }),
    );

    const chat: PageChat = {
      conversations: undefined,
      ask: vi.fn(),
      open: vi.fn(),
      askAboutNode: vi.fn(),
    };

    render(
      <PageChatProvider value={chat}>
        <AppView
          app={treeApp()}
          theme={THEME}
          weekStart="monday"
          timezone="America/New_York"
          api={fakeApi({ runDataset, listSplitDimensions })}
        />
      </PageChatProvider>,
    );

    expect(await screen.findByText("$142K")).toBeTruthy();
    expect(listSplitDimensions).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const zoomBefore = screen.getByTitle("Reset to 100%").textContent;

    fireEvent.click(screen.getByRole("button", { name: "Split Net revenue by dimension" }));
    expect(listSplitDimensions).toHaveBeenCalledWith("revenue-tree", "rev");

    fireEvent.click(await screen.findByRole("button", { name: /Sales channel/i }));
    expect(await screen.findByText("Sales channel = web")).toBeTruthy();
    expect(await screen.findByText("Sales channel = pos")).toBeTruthy();
    expect(screen.queryByText("Paid social")).toBeNull();
    expect(screen.getByText("Split: Sales channel")).toBeTruthy();
    expect(screen.getByTitle("Reset to 100%").textContent).toBe(zoomBefore);

    expect(screen.queryByRole("button", { name: "Ask about web" })).toBeNull();

    const webTrigger = screen.getByRole("button", { name: /web Sales channel = web/i });
    fireEvent.focus(webTrigger);
    fireEvent.pointerEnter(webTrigger);
    await waitFor(() => {
      expect(
        runDataset.mock.calls.some(
          ([, ds, , opts]) =>
            ds === "rev" &&
            opts?.sparkline === true &&
            opts.slice?.[0]?.member === "orders.sales_channel" &&
            opts.slice[0].value === "web",
        ),
      ).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "Split web by dimension" }));
    const popover = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
    if (popover === null) {
      throw new Error("Expected split popover to be open");
    }
    const scoped = within(popover);
    expect(scoped.queryByRole("button", { name: /Sales channel/i })).toBeNull();
    fireEvent.click(scoped.getByRole("button", { name: /Product type/i }));
    expect(await screen.findByText("Product type = Apparel")).toBeTruthy();
    expect(
      runDataset.mock.calls.some(
        ([, ds, , opts]) =>
          ds === "rev" &&
          opts?.splitBy === "products.product_type" &&
          opts.slice?.[0]?.value === "web",
      ),
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Clear split on Net revenue" }));
    expect((await screen.findAllByText("Paid social")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Sales channel = web")).toBeNull();
    expect(screen.queryByText("Product type = Apparel")).toBeNull();
    expect(screen.getByTitle("Reset to 100%").textContent).toBe(zoomBefore);
  });

  it("uses directional connectors without Other for non-additive metrics and refetches only for its inputs", async () => {
    const aovApp: App = {
      id: "aov-tree",
      title: "AOV Tree",
      inputs: {
        region: { type: "select", label: "Region", options: ["East", "West"] },
        team: { type: "select", label: "Team", options: ["Retail", "Wholesale"] },
      },
      datasets: {
        aov_ds: {
          measures: ["orders.average_order_value"],
          filters: [{ member: "orders.region", operator: "equals", values: ["$region"] }],
        },
      },
      layout: {
        fill: {
          id: "aov_tree",
          type: "driver_tree",
          root: {
            id: "aov",
            label: "Average order value",
            dataset: "aov_ds",
            field: "orders.average_order_value",
          },
        },
      },
    };
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, _dataset, inputs, opts) => {
      if (opts?.splitBy === "orders.sales_channel") {
        const prefix = inputs["region"] === "West" ? "West" : "All";
        return Promise.resolve({
          columns: [
            { name: "orders.sales_channel", title: "Sales channel", type: "string" },
            {
              name: "orders.average_order_value",
              title: "Average order value",
              type: "number",
              format: "currency",
              aggType: "number",
            },
          ],
          current: {
            dates: null,
            rows: Array.from({ length: 8 }, (_, idx) => ({
              "orders.sales_channel": `${prefix} Channel ${String(idx + 1)}`,
              "orders.average_order_value": 50 + idx,
            })),
            truncated: false,
          },
          comparison: null,
          note: null,
        });
      }
      return Promise.resolve({
        columns: [
          {
            name: "orders.average_order_value",
            title: "Average order value",
            type: "number",
            format: "currency",
            aggType: "number",
          },
        ],
        current: { dates: null, rows: [{ "orders.average_order_value": 54 }], truncated: false },
        comparison: null,
        note: null,
      });
    });
    const listSplitDimensions = vi.fn<Api["listSplitDimensions"]>(async () =>
      Promise.resolve({
        dimensions: [
          {
            name: "orders.sales_channel",
            title: "Sales channel",
            cube: "orders",
            cubeTitle: "Orders",
          },
        ],
      }),
    );

    render(
      <AppView
        app={aovApp}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset, listSplitDimensions })}
      />,
    );

    expect(await screen.findByText("$54.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Split Average order value by dimension" }));
    fireEvent.click(await screen.findByRole("button", { name: /Sales channel/i }));
    expect(await screen.findByText("All Channel 8")).toBeTruthy();
    expect(screen.queryByText(/Other \(/)).toBeNull();

    const splitReads = () =>
      runDataset.mock.calls.filter(([, , , opts]) => opts?.splitBy !== undefined).length;
    expect(splitReads()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Team, All" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Wholesale" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Team, Wholesale" }));
    });
    expect(screen.getByText("All Channel 8")).toBeTruthy();
    expect(splitReads()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Region, All" }));
    fireEvent.click(await screen.findByRole("radio", { name: "West" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("West Channel 8")).toBeTruthy();
  });
});
