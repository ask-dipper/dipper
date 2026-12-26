// Tests for the driver tree: the reads its branches, sparklines, and splits make, and full view.
import type { App, DatasetResult, DriverTreeComponent } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ApiError, type Api, type Inputs } from "../../api.ts";
import { PageProvider, type Page } from "../../page.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { DriverTreeView } from "./driver-tree.tsx";

const REV = "orders.net_revenue";
const DIMENSIONS = [
  { name: "orders.region", title: "Region", cube: "orders", cubeTitle: "Orders" },
  { name: "orders.channel", title: "Channel", cube: "orders", cubeTitle: "Orders" },
];

const TREE: DriverTreeComponent = {
  id: "tree",
  type: "driver_tree",
  title: "Drivers",
  root: {
    id: "total",
    label: "Total",
    dataset: "total",
    field: REV,
    relation: "sum",
    sparkline: true,
    children: [
      {
        id: "retail",
        label: "Retail",
        dataset: "retail",
        field: REV,
        collapsed: true,
        children: [{ id: "outlet", label: "Outlet", dataset: "outlet", field: REV }],
      },
    ],
  },
};

const DATASET: NonNullable<App["datasets"]>[string] = {
  measures: [REV],
  filters: [{ member: "orders.year", operator: "equals", values: ["$year"] }],
};

function appWith(layout: App["layout"]): App {
  return {
    id: "drivers",
    title: "Drivers",
    inputs: { year: { type: "select", options: ["2025", "2026"], default: "2026" } },
    datasets: { total: DATASET, retail: DATASET, outlet: DATASET },
    layout,
  };
}
const FILL = appWith({ fill: TREE });
const GRID = appWith([{ ...TREE, at: { x: 0, y: 0, w: 12, h: 24 } }]);

const result = (rows: DatasetResult["current"]["rows"], split?: string): DatasetResult => ({
  columns: [
    { name: split ?? "", title: "Split", type: "string" },
    { name: REV, title: "Net revenue", type: "number", aggType: "sum" },
  ],
  current: { dates: null, rows, truncated: false },
  comparison: null,
  note: null,
});

interface Read {
  /** The dataset, the input, and how it was read. */
  readonly name: string;
  readonly aborted: () => boolean;
  /** Answers with one row, or for a split with a row for each slice, largest first. */
  readonly answer: (value: number, slices?: readonly string[]) => Promise<void>;
  readonly fail: (error: Error) => Promise<void>;
}

type ReadOptions = Parameters<Api["runDataset"]>[3];

function readName(dataset: string, inputs: Inputs, options: ReadOptions): string {
  const slice = options?.slice?.map(({ value }) => String(value)).join("/");
  return [
    dataset,
    inputs["year"],
    ...(options?.sparkline === true ? ["sparkline"] : []),
    ...(options?.splitBy === undefined ? [] : [`by ${options.splitBy}`]),
    ...(slice === undefined ? [] : [`in ${slice}`]),
  ].join(" ");
}

/** A chat box that takes the focus when the person asks about a node. */
function WithChat({ children }: { readonly children: ReactNode }): ReactNode {
  const box = useRef<HTMLInputElement>(null);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (asked) {
      box.current?.focus();
    }
  }, [asked]);
  const chat = {
    conversations: undefined,
    ask: () => undefined,
    open: () => undefined,
    askAbout: () => {
      setAsked(true);
    },
  };
  return (
    <PageChatProvider value={chat}>
      {children}
      <input ref={box} aria-label="Ask Dipper" />
    </PageChatProvider>
  );
}

function scalar(current: number, prior?: number | null): DatasetResult {
  const value = result([{ [REV]: current }]);
  if (prior === undefined) {
    return value;
  }
  return {
    ...value,
    comparison: {
      compare: "previous_period",
      dates: { match: "in", periods: [] },
      rows: [{ [REV]: prior }],
      truncated: false,
    },
  };
}

interface ShowOptions {
  readonly app?: App;
  readonly strict?: boolean;
  readonly prior?: { readonly total: number; readonly retail: number | null };
}

/** The tree, with every read it makes held until the test answers it. */
function show({ app = FILL, strict = false, prior }: ShowOptions = {}) {
  const reads: Read[] = [];
  const dimensions: PromiseWithResolvers<{ dimensions: typeof DIMENSIONS }>[] = [];
  const api = fakeApi({
    runDataset: async (_app, dataset, inputs, options) => {
      const held = Promise.withResolvers<DatasetResult>();
      const by = options?.splitBy;
      reads.push({
        name: readName(dataset, inputs, options),
        aborted: () => options?.signal?.aborted === true,
        answer: async (value, slices = ["East", "West"]) => {
          await act(async () => {
            const rows =
              by === undefined
                ? [{ [REV]: value }]
                : slices.map((name, index) => ({ [by]: name, [REV]: value - index }));
            held.resolve(result(rows, by));
            await held.promise;
          });
        },
        fail: async (error) => {
          await act(async () => {
            held.reject(error);
            await held.promise.catch(() => undefined);
          });
        },
      });
      return held.promise;
    },
    listSplitDimensions: async () => {
      const held = Promise.withResolvers<{ dimensions: typeof DIMENSIONS }>();
      dimensions.push(held);
      return held.promise;
    },
  });
  const page = (year: string): Page => ({
    app,
    inputs: { year },
    api,
    slotMap: {},
    datasets: new Map([
      ["total", { state: "loaded", value: scalar(100, prior?.total) }],
      ["retail", { state: "loaded", value: scalar(40, prior?.retail) }],
    ]),
    weekStart: "monday",
    timezone: "America/New_York",
  });
  const drawn = (year: string) => (
    <PageProvider value={page(year)}>
      <WithChat>
        <DriverTreeView component={TREE} />
      </WithChat>
    </PageProvider>
  );
  const { rerender } = render(drawn("2026"), { reactStrictMode: strict });
  const settleDimensions = async (error?: Error) => {
    await act(async () => {
      const held = dimensions.at(-1);
      if (error === undefined) {
        held?.resolve({ dimensions: DIMENSIONS });
      } else {
        held?.reject(error);
      }
      await held?.promise.catch(() => undefined);
    });
  };
  return {
    dimensions,
    settleDimensions,
    /** The branch and split reads. A hover card may open by itself on a slow machine and read too. */
    names: () => reads.map(({ name }) => name).filter((name) => !name.includes("sparkline")),
    sparklines: () => reads.map(({ name }) => name).filter((name) => name.includes("sparkline")),
    /** The latest read of this name. */
    read: (name: string): Read => {
      const found = reads.findLast((read) => read.name === name);
      if (found === undefined) {
        throw new Error(`The tree didn't read ${name}.`);
      }
      return found;
    },
    pickYear: (year: string) => {
      rerender(drawn(year));
    },
  };
}

const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });
const press = (name: string | RegExp): void => {
  fireEvent.click(button(name));
};
const has = (text: string): boolean => screen.queryByText(text) !== null;

async function splitBy(node: string, dimension: string, page: ReturnType<typeof show>) {
  press(`Split ${node} by dimension`);
  if (page.dimensions.length === 1) {
    await page.settleDimensions();
  }
  press(new RegExp(`^${dimension}`));
}

it("offers period comparison when it is off", async () => {
  show();
  fireEvent.pointerEnter(button("Retail"));
  await screen.findByText(REV);
  expect(screen.queryByText(/^Turn period comparison on/)).not.toBeNull();
});

it.each([
  { retail: 45, message: "The drivers don't match Total in one or both periods." },
  {
    retail: null,
    message: "Dipper needs values for every driver in both periods to explain the change in Total.",
  },
])(
  "explains why contributions are missing with a prior value of $retail",
  async ({ retail, message }) => {
    show({ prior: { total: 110, retail } });
    fireEvent.pointerEnter(button("Retail"));
    await screen.findByText(REV);
    expect(screen.queryByText(/^Turn period comparison on/)).toBeNull();
    expect(has(message)).toBe(true);
  },
);

describe.each([false, true])("reads with StrictMode %p", (strict) => {
  it("reads a branch when it first opens, and again only on Retry", async () => {
    const page = show({ strict });
    expect(page.names()).toEqual([]);
    press(/^Expand Retail/);
    expect(page.names()).toEqual(["outlet 2026"]);
    await page.read("outlet 2026").fail(new Error("a stack trace"));
    expect(has("Something went wrong.")).toBe(true);
    press("Retry");
    expect(has("Something went wrong.")).toBe(false);
    await page.read("outlet 2026").fail(new ApiError("Hidden from you.", { code: "restricted" }));
    expect(has("Restricted")).toBe(true);
    expect(page.names()).toEqual(["outlet 2026", "outlet 2026"]);
  });

  it("keeps a closed branch until a filter changes, and drops the old filter's answer", async () => {
    const page = show({ strict });
    press(/^Expand Retail/);
    await page.read("outlet 2026").answer(11);
    press("Collapse Retail branch");
    expect(has("11")).toBe(false);
    press(/^Expand Retail/);
    expect(has("11")).toBe(true);
    page.pickYear("2025");
    expect(has("11")).toBe(false);
    page.pickYear("2026");
    expect(page.names()).toEqual(["outlet 2026", "outlet 2025", "outlet 2026"]);
    expect(page.read("outlet 2025").aborted()).toBe(true);
    await page.read("outlet 2025").answer(22);
    expect(has("22")).toBe(false);
    await page.read("outlet 2026").answer(33);
    expect(has("33")).toBe(true);
  });

  it("reads a sparkline on hover, once for each filter", async () => {
    const page = show({ strict });
    const hover = async () => {
      fireEvent.pointerEnter(button("Total"));
      await screen.findByText(/^Comparison is off/);
      fireEvent.pointerLeave(button("Total"));
      await waitFor(() => {
        expect(screen.queryByText(/^Comparison is off/)).toBeNull();
      });
    };
    await hover();
    await hover();
    expect(page.sparklines()).toEqual(["total 2026 sparkline"]);
    page.pickYear("2025");
    expect(page.sparklines()).toHaveLength(1);
    await hover();
    expect(page.sparklines()).toEqual(["total 2026 sparkline", "total 2025 sparkline"]);
  });

  it("reads splits again for a new filter, and nested ones within their slice", async () => {
    const page = show({ strict });
    await splitBy("Total", "Region", page);
    expect(has("Splitting by Region…")).toBe(true);
    await page.read("total 2026 by orders.region").answer(60);
    await splitBy("East", "Channel", page);
    await page.read("total 2026 by orders.channel in East").answer(9);
    expect(page.dimensions).toHaveLength(1);
    page.pickYear("2025");
    expect(has("Splitting by Region…")).toBe(true);
    expect(page.names()).toEqual([
      "total 2026 by orders.region",
      "total 2026 by orders.channel in East",
      "total 2025 by orders.region",
      "total 2025 by orders.channel in East",
    ]);
    await page.read("total 2026 by orders.region").answer(77);
    expect(has("77")).toBe(false);
    await page.read("total 2025 by orders.region").answer(50);
    await page.read("total 2025 by orders.channel in East").answer(8);
    expect(has("50")).toBe(true);
    expect(has("8")).toBe(true);
  });

  it("clears a split with what is under it, and forgets its unfinished reads", async () => {
    const page = show({ strict });
    await splitBy("Total", "Region", page);
    await page.read("total 2026 by orders.region").answer(60);
    await splitBy("East", "Channel", page);
    press("Clear split on Total");
    expect(page.read("total 2026 by orders.channel in East").aborted()).toBe(true);
    expect(has("East")).toBe(false);
    expect(has("Retail")).toBe(true);
    page.pickYear("2025");
    expect(page.names()).toHaveLength(2);
  });

  it("replaces a split, whose late answer changes nothing", async () => {
    const page = show({ strict });
    await splitBy("Total", "Region", page);
    await splitBy("Total", "Channel", page);
    expect(page.read("total 2026 by orders.region").aborted()).toBe(true);
    await page.read("total 2026 by orders.region").answer(60);
    expect(has("Splitting by Channel…")).toBe(true);
    await page.read("total 2026 by orders.channel").answer(70);
    expect(has("70")).toBe(true);
  });

  it("says why a split failed, and retries it", async () => {
    const page = show({ strict });
    await splitBy("Total", "Region", page);
    await page.read("total 2026 by orders.region").fail(new Error("a stack trace"));
    expect(has("Couldn't split by this dimension.")).toBe(true);
    press("Retry");
    await page.read("total 2026 by orders.region").fail(new ApiError("Too slow."));
    expect(has("Too slow.")).toBe(true);
    press("Retry");
    await page.read("total 2026 by orders.region").answer(60);
    expect(has("60")).toBe(true);
    expect(page.names()).toHaveLength(3);
  });

  it("reads a dataset's dimensions once, and again after a failure", async () => {
    const page = show({ strict });
    const open = "Split Total by dimension";
    press(open);
    press(open);
    press(open);
    expect(page.dimensions).toHaveLength(1);
    await page.settleDimensions(new Error("a stack trace"));
    expect(has("Couldn't split by this dimension.")).toBe(true);
    press("Retry");
    await page.settleDimensions(new ApiError("No access."));
    expect(has("No access.")).toBe(true);
    press(open);
    press(open);
    await page.settleDimensions();
    expect(has("Channel")).toBe(true);
    press(open);
    page.pickYear("2025");
    press(open);
    expect(has("Channel")).toBe(true);
    expect(page.dimensions).toHaveLength(3);
  });
});

describe("a split's slices", () => {
  it("show their own trends when the node is split another way", async () => {
    const page = show();
    // Total's card may open by itself too, so look only in the slice's own.
    const openCard = (slice: string): string | undefined =>
      [...document.querySelectorAll('[data-slot="hover-card-content"]')]
        .map(({ textContent }) => textContent)
        .find((text) => text.startsWith(slice));
    const hover = async (slice: string, trend: string) => {
      const card = button(new RegExp(`^${slice}`));
      fireEvent.pointerEnter(card);
      await waitFor(() => {
        expect(openCard(slice)).toContain(trend);
      });
      fireEvent.pointerLeave(card);
      await waitFor(() => {
        expect(openCard(slice)).toBeUndefined();
      });
    };
    const east = "total 2026 sparkline in East";
    const answered = "Not enough buckets for a trend line.";
    await splitBy("Total", "Region", page);
    await page.read("total 2026 by orders.region").answer(60);
    await hover("East", "Loading trend…");
    await page.read(east).answer(1);
    await hover("East", answered);
    await splitBy("Total", "Channel", page);
    await page.read("total 2026 by orders.channel").answer(70, ["Web", "Stores"]);
    await hover("Web", "Loading trend…");
    await page.read("total 2026 sparkline in Web").answer(2);
    await hover("Web", answered);
    await splitBy("Total", "Region", page);
    await page.read("total 2026 by orders.region").answer(60);
    await hover("East", answered);
    expect(page.sparklines().filter((name) => name === east)).toHaveLength(1);
  });

  it("keep their own splits when a filter changes their order", async () => {
    const page = show();
    await splitBy("Total", "Region", page);
    await page.read("total 2026 by orders.region").answer(60);
    await splitBy("East", "Channel", page);
    page.pickYear("2025");
    await page.read("total 2025 by orders.region").answer(50, ["West", "East"]);
    expect(screen.queryByRole("button", { name: "Clear split on West" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear split on East" })).not.toBeNull();
  });
});

describe("full view", () => {
  const openFullView = (): HTMLElement => {
    const opener = button("Expand full view");
    opener.focus();
    fireEvent.click(opener);
    return opener;
  };

  it("takes the focus, and gives it back when Escape closes it", async () => {
    show({ app: GRID });
    const opener = openFullView();
    const dialog = screen.getByRole("dialog", { name: "Drivers" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.queryAllByRole("button", { name: "Expand full view" })).toEqual([]);
    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it("stays open when Escape closes a split menu in it", async () => {
    const page = show({ app: GRID });
    openFullView();
    const view = within(screen.getByRole("dialog", { name: "Drivers" }));
    fireEvent.click(view.getByRole("button", { name: "Split Total by dimension" }));
    await page.settleDimensions();
    fireEvent.keyDown(button(/^Region/), { key: "Escape" });
    await waitFor(() => {
      expect(has("Split by dimension")).toBe(false);
    });
    expect(screen.queryByRole("dialog", { name: "Drivers" })).not.toBeNull();
  });

  it("leaves the focus to the chat when a question closes it", async () => {
    show({ app: GRID });
    openFullView();
    press("Ask about Total");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      // Radix gives the focus back in a timer.
      await new Promise((done) => setTimeout(done, 5));
    });
    expect(document.activeElement).toBe(screen.getByLabelText("Ask Dipper"));
  });
});
