import type { App, DatasetResult, DriverTreeComponent } from "@dipper/core/browser";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../../scripts/test/stubs.ts";
import { ApiError, type Api } from "../../api.ts";
import { fakeApi, THEME } from "../../../../test/client/fake-api.ts";
import { AppView } from "../../app-view/app-view.tsx";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { PageProvider } from "../../page.ts";
import { pageOf } from "../../../../test/client/components/page.tsx";
import { useTreeData } from "./driver-tree/use-tree-data.ts";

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
      sub_seo: {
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
            {
              id: "paid",
              label: "Paid social",
              subtitle: "Channel = paid",
              dataset: "paid",
              field: REV,
            },
            {
              id: "organic",
              label: "Organic",
              subtitle: "Channel = organic",
              dataset: "organic",
              field: REV,
              collapsed: true,
              children: [{ id: "sub_seo", label: "Organic SEO", dataset: "sub_seo", field: REV }],
            },
          ],
        },
      },
    },
  };
}

/** The elements showing this text on node cards, leaving out the waterfall's copy of a label. */
function onCards(text: string): HTMLElement[] {
  return screen
    .queryAllByText(text)
    .filter((element) => element.closest('[data-slot="driver-node-card"]') !== null);
}

describe("DriverTree component", () => {
  it("drops hover results with the old filter and reads them only on the next hover", async () => {
    const runDataset = vi.fn<Api["runDataset"]>().mockResolvedValue(SPARKLINE_RESULT);
    const page = pageOf(treeApp(), { rev: scalarResult(142000) }, { runDataset });
    const component: DriverTreeComponent = {
      id: "rev_tree",
      type: "driver_tree",
      root: { dataset: "rev", field: REV, sparkline: true },
    };
    const expanded = new Set<string>();
    const { result, rerender } = renderHook(
      (key: string) => useTreeData(component, expanded, key),
      {
        initialProps: "week",
        wrapper: ({ children }) => <PageProvider value={page}>{children}</PageProvider>,
      },
    );
    act(() => {
      result.current.requestSparkline("rev");
      result.current.requestSparkline("rev");
    });
    await waitFor(() => {
      expect(result.current.sparklines.get("rev")?.status).toBe("ready");
    });
    rerender("month");
    expect(result.current.sparklines.size).toBe(0);
    rerender("week");
    expect(result.current.sparklines.size).toBe(0);
    expect(runDataset).toHaveBeenCalledOnce();
    act(() => {
      result.current.requestSparkline("rev");
    });
    await waitFor(() => {
      expect(result.current.sparklines.get("rev")?.status).toBe("ready");
    });
    expect(runDataset).toHaveBeenCalledTimes(2);
  });

  it("restarts a lazy read after effect cleanup and ignores the cancelled reply", async () => {
    const cancelled = Promise.withResolvers<DatasetResult>();
    const current = scalarResult(142000);
    const runDataset = vi
      .fn<Api["runDataset"]>()
      .mockReturnValueOnce(cancelled.promise)
      .mockResolvedValue(current);
    const page = pageOf(treeApp(), {}, { runDataset });
    const component: DriverTreeComponent = {
      id: "rev_tree",
      type: "driver_tree",
      root: { dataset: "rev", field: REV },
    };
    const expanded = new Set<string>();
    const { result } = renderHook(() => useTreeData(component, expanded, "initial"), {
      reactStrictMode: true,
      wrapper: ({ children }) => <PageProvider value={page}>{children}</PageProvider>,
    });

    expect(runDataset).toHaveBeenCalledTimes(2);
    expect(runDataset.mock.calls[0]?.[3]?.signal?.aborted).toBe(true);
    expect(runDataset.mock.calls[1]?.[3]?.signal?.aborted).toBe(false);
    await waitFor(() => {
      expect(result.current.datasetStates.get("rev")).toEqual({ status: "ready", result: current });
    });
    await act(async () => {
      cancelled.resolve(scalarResult(1));
      await cancelled.promise;
    });
    expect(result.current.datasetStates.get("rev")).toEqual({ status: "ready", result: current });
  });

  it("skips collapsed datasets on mount and shows root variance at rest", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(142000, 127800));
      }
      if (dataset === "paid") {
        return Promise.resolve(scalarResult(82000, 72000));
      }
      if (dataset === "organic") {
        return Promise.resolve(scalarResult(60000, 55800));
      }
      return Promise.reject(new Error(`Unexpected read: ${dataset}`));
    });

    render(
      <AppView
        app={treeApp()}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );

    expect(await screen.findByText("$142K")).toBeTruthy();
    expect(screen.getByText("was $127.8K · +$14.2K vs prior period")).toBeTruthy();
    expect(screen.getByText("was $72K")).toBeTruthy();
    expect(screen.getByText("was $55.8K")).toBeTruthy();
    expect(screen.getByText("was $72K").closest("[data-export-hidden]")).toBeNull();
    expect(screen.queryByText("Organic SEO")).toBeNull();
    const calledDatasets = runDataset.mock.calls.map(([, dataset, , opts]) => ({
      dataset,
      sparkline: opts?.sparkline,
    }));
    expect(calledDatasets).toEqual([
      { dataset: "rev", sparkline: undefined },
      { dataset: "paid", sparkline: undefined },
      { dataset: "organic", sparkline: undefined },
    ]);
  });

  it("lazily fetches collapsed children on expand, adds synthetic Other, and keeps zoom", async () => {
    // With a zero-size viewport the automatic fit never runs, even when a branch finishes loading.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1100, 700),
    );
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(142000, 127800));
      }
      if (dataset === "paid") {
        return Promise.resolve(scalarResult(82000, 72000));
      }
      if (dataset === "organic") {
        return Promise.resolve(scalarResult(60000, 55800));
      }
      return Promise.resolve(scalarResult(58500, 54800));
    });

    render(
      <AppView
        app={treeApp()}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );

    expect(await screen.findByText("$60K")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const zoomLabelBefore = screen.getByTitle("Reset to 100%").textContent;
    expect(zoomLabelBefore).not.toBe("100%");

    fireEvent.click(screen.getByRole("button", { name: /Expand Organic/i }));
    expect(await screen.findByText("Organic SEO")).toBeTruthy();
    await screen.findAllByText("Other (unattributed)");
    expect(onCards("Other (unattributed)")).toHaveLength(1);
    expect(screen.getByTitle("Reset to 100%").textContent).toBe(zoomLabelBefore);
    expect(runDataset.mock.calls.some(([, dataset]) => dataset === "sub_seo")).toBe(true);
  });

  it("shows share of parent on connectors when comparison is off", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(100000));
      }
      if (dataset === "paid") {
        return Promise.resolve(scalarResult(65000));
      }
      return Promise.resolve(scalarResult(35000));
    });

    render(
      <AppView
        app={treeApp()}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );

    expect(await screen.findByText("$100K")).toBeTruthy();
    expect(screen.getByText(/65%/)).toBeTruthy();
    expect(screen.getByText(/35%/)).toBeTruthy();
    expect(screen.queryByText(/^was /)).toBeNull();
  });

  it("shows how to fix a grouped node even when its limit hides the other rows", async () => {
    const app = treeApp();
    const paid = { measures: [REV], dimensions: ["orders.channel"], limit: 1 };
    const runDataset: Api["runDataset"] = async (_app, dataset) =>
      Promise.resolve(dataset === "paid" ? scalarResult(4, 8) : scalarResult(20, 10));
    render(
      <AppView
        app={{ ...app, datasets: { ...app.datasets, paid } }}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );
    expect(await screen.findByText(/Remove grouping.*paid/)).toBeTruthy();
    expect(onCards("$4.00")).toHaveLength(0);
    expect(onCards("$20.00")).toHaveLength(2);
  });

  it("isolates restricted and failed nodes and lets failed nodes retry", async () => {
    let paidAttempts = 0;
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(142000, 127800));
      }
      if (dataset === "organic") {
        return Promise.reject(new ApiError("You can't query this branch.", { code: "restricted" }));
      }
      paidAttempts += 1;
      if (paidAttempts === 1) {
        return Promise.reject(new ApiError("Temporary upstream failure.", { code: "upstream" }));
      }
      return Promise.resolve(scalarResult(82000, 72000));
    });

    render(
      <AppView
        app={treeApp()}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );

    expect(await screen.findByText("$142K")).toBeTruthy();
    expect(await screen.findByText("Restricted")).toBeTruthy();
    expect(await screen.findByText("Temporary upstream failure.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    expect(await screen.findByText("$82K")).toBeTruthy();
    expect(paidAttempts).toBe(2);
  });

  it("lazily fetches sparkline data only on node hover", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset, _inputs, opts) => {
      if (opts?.sparkline === true && dataset === "rev") {
        return Promise.resolve(SPARKLINE_RESULT);
      }
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(142000, 127800));
      }
      if (dataset === "paid") {
        return Promise.resolve(scalarResult(82000, 72000));
      }
      return Promise.resolve(scalarResult(60000, 55800));
    });

    render(
      <AppView
        app={treeApp()}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );

    expect(await screen.findByText("$142K")).toBeTruthy();
    expect(runDataset.mock.calls.some(([, , , opts]) => opts?.sparkline === true)).toBe(false);

    const rootTrigger = screen.getByRole("button", { name: /^Net revenue$/i });
    fireEvent.focus(rootTrigger);
    fireEvent.pointerEnter(rootTrigger);

    await waitFor(() => {
      expect(
        runDataset.mock.calls.some(
          ([, dataset, , opts]) => dataset === "rev" && opts?.sparkline === true,
        ),
      ).toBe(true);
    });
    expect(await waitFor(() => document.querySelector('[data-slot="sparkline"]'))).not.toBeNull();
    expect(document.querySelector('[data-line="current"]')).not.toBeNull();
  });

  it("lets published ready nodes ask dipper with frozen node metadata", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(142000, 127800));
      }
      if (dataset === "paid") {
        return Promise.resolve(scalarResult(82000, 72000));
      }
      if (dataset === "organic") {
        return Promise.reject(new ApiError("You can't query this branch.", { code: "restricted" }));
      }
      return Promise.resolve(scalarResult(60000, 55800));
    });
    const askAboutNode = vi.fn();
    const chat: PageChat = {
      conversations: undefined,
      ask: vi.fn(),
      open: vi.fn(),
      askAboutNode,
    };

    render(
      <PageChatProvider value={chat}>
        <AppView
          app={treeApp()}
          theme={THEME}
          weekStart="monday"
          timezone="America/New_York"
          api={fakeApi({ runDataset })}
        />
      </PageChatProvider>,
    );

    expect(await screen.findByText("$142K")).toBeTruthy();
    expect(await screen.findByText("Restricted")).toBeTruthy();

    const rootAsk = screen.getByRole("button", { name: "Ask about Net revenue" });
    expect(rootAsk.getAttribute("data-export-hidden")).toBe("true");
    expect(rootAsk.getAttribute("data-node-interactive")).toBe("true");
    expect(screen.queryByRole("button", { name: "Ask about Organic" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Ask about Other/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Ask about Paid social" }));
    expect(askAboutNode).toHaveBeenCalledTimes(1);
    expect(askAboutNode.mock.calls[0]?.[0]).toMatchObject({
      app: "revenue-tree",
      component: "rev_tree",
      nodeId: "paid",
      nodePath: ["Net revenue", "Paid social"],
      dataset: "paid",
      metric: REV,
      subtitle: "Channel = paid",
      parent: { id: "net_rev", label: "Net revenue", relation: "sum" },
      dateMember: "orders.ordered_at",
      dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
      comparisonDates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
    });
  });

  it("hides node ask buttons on draft apps and when chat is unavailable", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(100000));
      }
      if (dataset === "paid") {
        return Promise.resolve(scalarResult(65000));
      }
      return Promise.resolve(scalarResult(35000));
    });
    const chat: PageChat = {
      conversations: undefined,
      ask: vi.fn(),
      open: vi.fn(),
      askAboutNode: vi.fn(),
    };

    const { rerender } = render(
      <PageChatProvider value={chat}>
        <AppView
          app={treeApp()}
          theme={THEME}
          weekStart="monday"
          timezone="America/New_York"
          api={fakeApi({ runDataset })}
          changed={new Set(["rev_tree"])}
        />
      </PageChatProvider>,
    );

    expect(await screen.findByText("$100K")).toBeTruthy();
    expect(await screen.findByText("$65K")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Ask about / })).toBeNull();

    rerender(
      <AppView
        app={treeApp()}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Ask about / })).toBeNull();
  });

  it("auto-compacts 10K+ nodes, shows root-unit pills by default, and supports impactUnits: parent", async () => {
    const numResult = (
      field: string,
      title: string,
      current: number,
      previous: number,
      format: "currency" | "number" = "currency",
    ): DatasetResult => ({
      columns: [{ name: field, title, type: "number", format }],
      current: {
        dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
        rows: [{ [field]: current }],
        truncated: false,
      },
      comparison: {
        compare: "previous_period",
        dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
        rows: [{ [field]: previous }],
        truncated: false,
      },
      note: null,
    });

    const buildApp = (impactUnits?: "root" | "parent"): App => ({
      id: "large-directional",
      title: "Large Directional Tree",
      inputs: {
        range: {
          type: "date_range",
          default: { operator: "in_last", count: 4, unit: "week", compare: "previous_period" },
        },
      },
      datasets: {
        rev: { measures: [REV], compare: true },
        orders: { measures: ["orders.count"], compare: true },
        aov: { measures: ["orders.aov"], compare: true },
        rev_ex: { measures: ["orders.rev_ex"], compare: true },
        units_per_order: { measures: ["orders.units_per_order"], compare: true },
        price_per_unit: { measures: ["orders.price_per_unit"], compare: true },
      },
      layout: {
        fill: {
          id: "rev_tree",
          type: "driver_tree",
          ...(impactUnits === undefined ? {} : { impactUnits }),
          root: {
            id: "net_rev",
            label: "Net revenue",
            dataset: "rev",
            field: REV,
            relation: "product",
            children: [
              { id: "orders", label: "Orders", dataset: "orders", field: "orders.count" },
              {
                id: "aov",
                label: "Average order value",
                dataset: "aov",
                field: "orders.aov",
                relation: "sum",
                children: [
                  {
                    id: "rev_ex",
                    label: "Revenue excluding shipping",
                    dataset: "rev_ex",
                    field: "orders.rev_ex",
                    relation: "product",
                    children: [
                      {
                        id: "units",
                        label: "Net units per order",
                        dataset: "units_per_order",
                        field: "orders.units_per_order",
                      },
                      {
                        id: "price",
                        label: "Net product sales per unit",
                        dataset: "price_per_unit",
                        field: "orders.price_per_unit",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
    });

    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(numResult(REV, "Net revenue", 66_316_568, 10_985_916, "currency"));
      }
      if (dataset === "orders") {
        return Promise.resolve(numResult("orders.count", "Orders", 281_201, 42_349, "number"));
      }
      if (dataset === "aov") {
        return Promise.resolve(numResult("orders.aov", "Average order value", 235.83, 259.41));
      }
      if (dataset === "rev_ex") {
        return Promise.resolve(
          numResult("orders.rev_ex", "Revenue excluding shipping", 229.06, 253.78),
        );
      }
      if (dataset === "units_per_order") {
        return Promise.resolve(
          numResult("orders.units_per_order", "Net units per order", 1.5, 1.505, "number"),
        );
      }
      return Promise.resolve(
        numResult("orders.price_per_unit", "Net product sales per unit", 154, 170.5, "currency"),
      );
    });

    const { rerender } = render(
      <AppView
        app={buildApp()}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );

    const revHeadline = await screen.findByText("$66.3M");
    expect(revHeadline.closest("p")?.getAttribute("title")).toBe("$66,316,568");
    expect(screen.getByText(/was \$11M · \+\$55\.3M vs prior period/)).toBeTruthy();
    expect(screen.getByText("281.2K")).toBeTruthy();
    expect(screen.getByText("was 42.3K")).toBeTruthy();
    expect(onCards("-$131.2K")).toHaveLength(1);
    // Price per unit and its parent both moved net revenue by about -$4M.
    expect(onCards("-$4M")).toHaveLength(2);

    // The waterfall runs the leaf drivers from the largest increase to the largest decrease.
    const waterfall = screen.getByRole("group", { name: "What changed Net revenue" });
    expect(
      [...waterfall.querySelectorAll("[title]")].map((element) => element.getAttribute("title")),
    ).toEqual([
      "Orders",
      "Not attributed",
      "Net units per order",
      "Net product sales per unit",
      "Net change",
    ]);
    expect(screen.queryByText(/pp\b/)).toBeNull();

    // Hovering anywhere on the card (e.g., the headline value) opens the hover card
    const revCard = revHeadline.closest('[data-slot="driver-node-card"]');
    if (revCard === null) {
      throw new Error("Expected driver-node-card element");
    }
    fireEvent.pointerEnter(revCard);
    expect(await screen.findByText("Current period")).toBeTruthy();
    expect(await screen.findByText("$66,316,568")).toBeTruthy();
    fireEvent.pointerLeave(revCard);

    // Keyboard focus on the title button also opens the hover card with root & parent impact
    fireEvent.focus(screen.getByRole("button", { name: /^Net product sales per unit$/i }));
    expect(
      await screen.findByText(
        /Contributed -\$4,010,\d{3} toward Net revenue \(-\$24\.79 toward Revenue excluding shipping\)\./,
      ),
    ).toBeTruthy();

    // Switching to impactUnits: "parent" restores parent-unit pills
    rerender(
      <AppView
        app={buildApp("parent")}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({ runDataset })}
      />,
    );
    expect(await screen.findByText("-$0.81")).toBeTruthy();
    expect(screen.getByText("-$24.79")).toBeTruthy();
  });

  it("suppresses the hover card while panning the canvas and keeps card buttons working", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) => {
      if (dataset === "rev") {
        return Promise.resolve(scalarResult(142000, 127800));
      }
      if (dataset === "paid") {
        return Promise.resolve(scalarResult(82000, 72000));
      }
      return Promise.resolve(scalarResult(60000, 55800));
    });
    const askAboutNode = vi.fn();
    const chat: PageChat = {
      conversations: undefined,
      ask: vi.fn(),
      open: vi.fn(),
      askAboutNode,
    };

    render(
      <PageChatProvider value={chat}>
        <AppView
          app={treeApp()}
          theme={THEME}
          weekStart="monday"
          timezone="America/New_York"
          api={fakeApi({ runDataset })}
        />
      </PageChatProvider>,
    );

    const paidValue = await screen.findByText("$82K");
    const paidCard = paidValue.closest('[data-slot="driver-node-card"]');
    if (paidCard === null) {
      throw new Error("Expected driver-node-card element");
    }

    // Start dragging the canvas from the non-button card surface; hover card must stay closed
    fireEvent.pointerDown(paidCard, { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerEnter(paidCard);
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(screen.queryByText("Prior period")).toBeNull();

    // End drag, then hover card opens normally
    fireEvent.pointerUp(window);
    fireEvent.pointerLeave(paidCard);
    fireEvent.pointerEnter(paidCard);
    expect(await screen.findByText("Prior period")).toBeTruthy();

    // Card buttons (Ask and branch toggle) still work
    fireEvent.click(screen.getByRole("button", { name: "Ask about Paid social" }));
    expect(askAboutNode).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Expand Organic/i }));
    expect(await screen.findByText("Organic SEO")).toBeTruthy();
  });
});
