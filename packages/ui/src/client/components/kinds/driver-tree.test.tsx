// @vitest-environment happy-dom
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
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1100);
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

describe("DriverTree component", () => {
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

    expect(await screen.findByText("$142,000")).toBeTruthy();
    expect(screen.getByText(/\+\$14,200/)).toBeTruthy();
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

    expect(await screen.findByText("$60,000")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const zoomLabelBefore = screen.getByTitle("Reset to 100%").textContent;
    expect(zoomLabelBefore).not.toBe("100%");

    fireEvent.click(screen.getByRole("button", { name: /Expand Organic/i }));
    expect(await screen.findByText("Organic SEO")).toBeTruthy();
    expect(await screen.findByText("Other (unattributed)")).toBeTruthy();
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

    expect(await screen.findByText("$100,000")).toBeTruthy();
    expect(screen.getByText(/65%/)).toBeTruthy();
    expect(screen.getByText(/35%/)).toBeTruthy();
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

    expect(await screen.findByText("$142,000")).toBeTruthy();
    expect(await screen.findByText("Restricted")).toBeTruthy();
    expect(await screen.findByText("Temporary upstream failure.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    expect(await screen.findByText("$82,000")).toBeTruthy();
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

    expect(await screen.findByText("$142,000")).toBeTruthy();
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

    expect(await screen.findByText("$142,000")).toBeTruthy();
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

    expect(await screen.findByText("$100,000")).toBeTruthy();
    expect(await screen.findByText("$65,000")).toBeTruthy();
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
});
