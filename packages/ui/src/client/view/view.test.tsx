import type { DatasetResult, LiveApp, ThemeResult } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, setSystemTime } from "bun:test";
import { spyOnGetter, stubGlobal } from "../../../../../scripts/test/stubs.ts";
import { onTestFinished } from "bun:test";
import { ToolView, viewIn, type ViewHost } from "./view.tsx";

/** Gives every observed element a frame's width, which happy-dom doesn't measure. */
function frameOf(width: number) {
  return class {
    readonly #callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.#callback = callback;
    }
    observe(target: Element): void {
      const contentRect = new DOMRectReadOnly(0, 0, width, 600);
      const sizes = { borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] };
      this.#callback([{ target, contentRect, ...sizes }], this);
    }
    readonly unobserve = vi.fn();
    readonly disconnect = vi.fn();
  };
}

const count = { name: "orders.count", title: "Orders Count", type: "number" as const };

const app: LiveApp = {
  id: "sales",
  title: "Sales",
  can: {
    edit: false,
    setVisibility: false,
    setOwner: false,
    lock: false,
    archive: false,
    restore: false,
  },
  inputs: { channel: { type: "select", options: ["online", "wholesale"] } },
  datasets: {
    totals: {
      measures: [count.name],
      filters: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }],
    },
  },
  layout: [
    {
      id: "orders",
      type: "kpi",
      at: { x: 0, y: 0, w: 12, h: 8 },
      dataset: "totals",
      field: count.name,
    },
  ],
};

const totals: DatasetResult = {
  columns: [count],
  current: { dates: null, rows: [{ [count.name]: 3 }], truncated: false },
  comparison: null,
  note: null,
};

const theme: ThemeResult = { chart: { light: {}, dark: {} }, colors: {} };

/** A tool's reply as Dipper's MCP server sends it, with the time its data is complete up to. */
const reply = (result: unknown, asOf?: string | null) => {
  const content = asOf === undefined ? { result } : { result, asOf };
  return { content: [{ type: "text", text: JSON.stringify(content) }], structuredContent: content };
};

/** 6 AM in New York, the client's time zone. */
const SIX_AM = "2026-11-10T11:00:00.000Z";

/** A host whose tools answer with the theme, the calendar, and the totals. */
function fakeHost(asOf?: string, timezone = "America/New_York") {
  const results: Record<string, unknown> = {
    "theme.get": theme,
    "calendar.get": { weekStart: "monday", timezone },
    run_dataset: totals,
  };
  const callServerTool = vi.fn<ViewHost["callServerTool"]>(async ({ name, arguments: args }) => {
    const command = args["command"];
    const result = results[typeof command === "string" ? command : name];
    return Promise.resolve(reply(result, name === "run_dataset" ? asOf : undefined));
  });
  const updateModelContext = vi.fn<ViewHost["updateModelContext"]>(async () => Promise.resolve({}));
  return { callServerTool, updateModelContext };
}

describe("the view", () => {
  it("draws get_app's app, and tells the model the input values after each change", async () => {
    const host = fakeHost();
    render(<ToolView reply={reply(app)} host={host} />);
    expect(await screen.findByText("3")).toBeDefined();
    expect(host.updateModelContext).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Channel" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "online" }));
    const inputs = { channel: "online" };
    expect(host.updateModelContext).toHaveBeenCalledOnce();
    const [context] = host.updateModelContext.mock.calls[0] ?? [];
    expect(context?.structuredContent).toStrictEqual({ app: "sales", inputs });
    expect(context?.content[0]?.text).toContain(JSON.stringify(inputs));
    await waitFor(() => {
      expect(host.callServerTool).toHaveBeenLastCalledWith({
        name: "run_dataset",
        arguments: { app: "sales", dataset: "totals", inputs },
      });
    });
  });

  it("lays an app out at laptop width, shrunk to fit a narrower frame", async () => {
    stubGlobal("ResizeObserver", frameOf(720));
    render(<ToolView reply={reply(app)} host={fakeHost()} />);
    const title = await screen.findByRole("heading", { name: "Sales" });
    const page = title.closest<HTMLElement>("[style*='zoom']");
    expect(page?.style.width).toBe("1080px");
    expect(page?.style.getPropertyValue("zoom")).toBe(String(720 / 1080));
  });

  it("draws an app at full size in a frame as wide as a laptop's", async () => {
    stubGlobal("ResizeObserver", frameOf(1200));
    render(<ToolView reply={reply(app)} host={fakeHost()} />);
    const title = await screen.findByRole("heading", { name: "Sales" });
    expect(title.closest("[style*='zoom']")).toBeNull();
  });

  it("shows no export buttons, since Dipper has no exports in a chat", async () => {
    render(<ToolView reply={reply(app)} host={fakeHost()} />);
    expect(await screen.findByText("3")).toBeDefined();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByRole("combobox", { name: "Channel" })).toBeDefined();
  });

  it("draws a query's single number as a KPI, without dates it doesn't know", async () => {
    const result = { columns: [count], rows: [{ [count.name]: 12 }], truncated: false };
    render(<ToolView reply={reply(result)} host={fakeHost()} />);
    expect(await screen.findByText("12")).toBeDefined();
    expect(screen.queryByText("All dates")).toBeNull();
    expect(screen.getByText("Period and filters are not available for this result.")).toBeDefined();
  });

  it("switches a query's chart to a table of the same rows", async () => {
    const channel = { name: "orders.channel", title: "Orders Channel", type: "string" as const };
    const rows = [
      { [channel.name]: "online", [count.name]: 12 },
      { [channel.name]: "wholesale", [count.name]: 5 },
    ];
    // happy-dom lays nothing out, so give the table's scroller a size to draw rows in.
    spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
    const host = fakeHost();
    render(
      <ToolView reply={reply({ columns: [channel, count], rows, truncated: false })} host={host} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Table" }));
    expect(screen.getByRole("cell", { name: "wholesale" })).toBeDefined();
    expect(host.callServerTool).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: "query" }),
    );
  });

  it("keeps the query's period, filters and caveats visible in chart and table mode", async () => {
    const result = { columns: [count], rows: [{ [count.name]: 12 }], truncated: true };
    const response = {
      ...reply(result, null),
      _meta: {
        queryContext: {
          timeDimensions: [
            { dimension: "orders.ordered_at", dateRange: ["2026-03-01", "2026-03-31"] },
          ],
          filters: [
            {
              or: [
                { member: "orders.channel", operator: "equals", values: ["online", "wholesale"] },
                { member: "orders.region", operator: "notSet" },
              ],
            },
          ],
          segments: ["orders.returning_customers"],
          hasSql: true,
        },
      },
    };
    render(<ToolView reply={response} host={fakeHost()} />);

    const period = "Period: Orders ordered at: Mar 1 – 31, 2026";
    expect(await screen.findByText(period)).toBeDefined();
    expect(
      screen.getByText(
        "Filters: (Orders channel is online or wholesale, or Orders region is missing) and Orders returning customers",
      ),
    ).toBeDefined();
    expect(
      screen.getByText("The query also runs calculations or filters on these rows."),
    ).toBeDefined();
    expect(
      screen.getByText("Dipper can't tell how current the data is. Check Data health in Dipper."),
    ).toBeDefined();
    const truncated = "Some rows were left out. Ask for a shorter period or add a filter.";
    expect(screen.getByText(truncated)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByText(period)).toBeDefined();
    expect(screen.getByText(truncated)).toBeDefined();
  });

  it("shows each comparison period without guessing dates from returned rows", async () => {
    const result = { columns: [count], rows: [{ [count.name]: 12 }], truncated: false };
    const response = {
      ...reply(result, SIX_AM),
      _meta: {
        queryContext: {
          timeDimensions: [
            { dimension: "orders.ordered_at", compareDateRange: ["this month", "last month"] },
          ],
          limit: 10,
        },
      },
    };
    render(<ToolView reply={response} host={fakeHost()} />);
    expect(
      await screen.findByText("Period: Orders ordered at: this month vs. last month"),
    ).toBeDefined();
    expect(screen.getByText("Filters: No additional filters")).toBeDefined();
    expect(screen.getByText("Query limit: 10 rows per period")).toBeDefined();
    expect(screen.queryByText(/Some rows were left out/)).toBeNull();
  });

  it("shows date filters and negative matches without implying the result covers all dates", async () => {
    const result = { columns: [count], rows: [], truncated: false };
    const response = {
      ...reply(result),
      _meta: {
        queryContext: {
          filters: [
            {
              member: "orders.ordered_at",
              operator: "inDateRange",
              values: ["2026-03-01", "2026-03-31"],
            },
            { member: "orders.channel", operator: "notEquals", values: ["wholesale", "retail"] },
          ],
        },
      },
    };
    render(<ToolView reply={response} host={fakeHost()} />);
    expect(await screen.findByText("Period: No separate date range")).toBeDefined();
    expect(
      screen.getByText(
        "Filters: Orders ordered at is in Mar 1 – 31, 2026 and (Orders channel is not wholesale and Orders channel is not retail)",
      ),
    ).toBeDefined();
  });

  it("says how complete a query's data is, beside its rows", async () => {
    setSystemTime(new Date("2026-11-10T15:00:00.000Z"));
    try {
      const result = { columns: [count], rows: [{ [count.name]: 12 }], truncated: false };
      render(<ToolView reply={reply(result, SIX_AM)} host={fakeHost()} />);
      expect(await screen.findByText("12")).toBeDefined();
      const time = screen.getByText("6:00 AM", { selector: "time" });
      expect(time.getAttribute("datetime")).toBe(SIX_AM);
      expect(time.parentElement?.textContent).toBe("As of 6:00 AM");
      cleanup();
      render(<ToolView reply={reply(result)} host={fakeHost()} />);
      expect(await screen.findByText("12")).toBeDefined();
      expect(screen.queryByText(/As of/)).toBeNull();
    } finally {
      setSystemTime();
    }
  });

  it("shows a tool's error", async () => {
    const error = { isError: true, content: [{ type: "text", text: "not_found: No app x." }] };
    render(<ToolView reply={error} host={fakeHost()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("No app x.");
  });
});

/** A host that refuses every call the view starts, as one that denies them does. */
function refusingHost() {
  const callServerTool = vi.fn<ViewHost["callServerTool"]>(async () =>
    Promise.reject(new Error("The person denied this call.")),
  );
  const updateModelContext = vi.fn<ViewHost["updateModelContext"]>(async () =>
    Promise.reject(new Error("Model context isn't supported.")),
  );
  return { callServerTool, updateModelContext };
}

describe("the view when the host doesn't answer", () => {
  it("replaces the loading line when the tool call is cancelled or denied", async () => {
    const element = document.createElement("div");
    document.body.append(element);
    const view = viewIn(element, fakeHost());
    act(view.cancelled);
    expect((await screen.findByRole("status")).textContent).toBe(
      "The request was stopped before it finished, so there is nothing to show.",
    );
    element.remove();
  });

  it("replaces the loading line when it can't connect to the host", async () => {
    const element = document.createElement("div");
    document.body.append(element);
    const view = viewIn(element, fakeHost());
    act(view.unconnected);
    expect((await screen.findByRole("status")).textContent).toBe(
      "Dipper couldn't connect to this chat. Ask the assistant again.",
    );
    element.remove();
  });

  it("draws a query's rows in the plain look when the theme and calendar calls fail", async () => {
    const result = { columns: [count], rows: [{ [count.name]: 12 }], truncated: false };
    render(<ToolView reply={reply(result)} host={refusingHost()} />);
    expect(await screen.findByText("12")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says the assistant may not see the values on screen when the host won't take them", async () => {
    const host = { ...fakeHost(), updateModelContext: refusingHost().updateModelContext };
    render(<ToolView reply={reply(app)} host={host} />);
    expect(await screen.findByText("3")).toBeDefined();
    const unseen = /The assistant may not see the values on screen/u;
    expect(screen.queryByText(unseen)).toBeNull();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Channel" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "online" }));
    expect((await screen.findByText(unseen)).getAttribute("role")).toBe("status");
  });

  it.each([
    ["2026-01-01", "Jan 1"],
    ["2026-01-01T06:30:00Z", "Dec 31, 2025"],
  ])("dates an archived app in the client's zone: %s", async (at, expected) => {
    setSystemTime(new Date("2026-01-02T12:00:00Z"));
    onTestFinished(() => {
      setSystemTime();
    });
    const archived = {
      id: "old-sales",
      title: "Old sales",
      archived: { by: "maya@acme.com", at },
      can: app.can,
    };
    render(<ToolView reply={reply(archived)} host={fakeHost(undefined, "America/Los_Angeles")} />);
    const line = await screen.findByText(/^Old sales is archived\./u);
    expect(line.textContent).toBe(
      `Old sales is archived. maya@acme.com archived it on ${expected}.`,
    );
    expect(line.getAttribute("role")).toBe("status");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
