// Tests for the driver tree: what a split's slices show belongs to the slice, not to its place.
import type { App, DatasetResult, DriverTreeComponent } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import type { Api } from "../../api.ts";
import { PageProvider, type Page } from "../../page.ts";
import { DriverTreeView } from "./driver-tree.tsx";

const REV = "orders.net_revenue";
const REGION = "orders.region";
const CHANNEL = "orders.channel";

const TREE: DriverTreeComponent = {
  id: "tree",
  type: "driver_tree",
  title: "Drivers",
  root: { id: "total", label: "Total", dataset: "total", field: REV, sparkline: true },
};

const APP: App = {
  id: "drivers",
  title: "Drivers",
  inputs: { year: { type: "select", options: ["2025", "2026"], default: "2026" } },
  datasets: {
    total: {
      measures: [REV],
      filters: [{ member: "orders.year", operator: "equals", values: ["$year"] }],
    },
  },
  layout: { fill: TREE },
};

/** Each split's slices, largest first. East leads in 2026 and West in 2025. */
const SLICES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  [`${REGION} 2026`]: { East: 60, West: 40 },
  [`${REGION} 2025`]: { West: 55, East: 35 },
  [`${CHANNEL} 2026`]: { Web: 70, Stores: 30 },
  [`${CHANNEL} 2025`]: { Web: 25, Stores: 10 },
};

/** The day each slice's trend covers, which its hover card writes under the line. */
const TREND_DAYS: Readonly<Record<string, string>> = {
  East: "2026-03-01",
  Web: "2026-07-01",
};

function result(
  rows: DatasetResult["current"]["rows"],
  { split, day }: { readonly split?: string | undefined; readonly day?: string | undefined } = {},
): DatasetResult {
  return {
    columns: [
      ...(split === undefined ? [] : [{ name: split, title: "Split", type: "string" as const }]),
      { name: REV, title: "Net revenue", type: "number", aggType: "sum" },
    ],
    current: {
      dates: day === undefined ? null : { match: "in", periods: [{ first: day, last: day }] },
      rows,
      truncated: false,
    },
    comparison: null,
    note: null,
  };
}

function show() {
  const trends: string[] = [];
  const runDataset: Api["runDataset"] = async (_app, _dataset, inputs, options) => {
    const slice = (options?.slice ?? []).map(({ value }) => String(value)).join("/");
    const split = options?.splitBy;
    if (split !== undefined) {
      const slices = SLICES[`${split} ${String(inputs["year"])}`] ?? {};
      const rows = Object.entries(slices).map(([name, value]) => ({ [split]: name, [REV]: value }));
      return Promise.resolve(result(rows, { split }));
    }
    trends.push(slice);
    return Promise.resolve(result([{ [REV]: 1 }, { [REV]: 2 }], { day: TREND_DAYS[slice] }));
  };
  const api = fakeApi({
    runDataset,
    listSplitDimensions: async () =>
      Promise.resolve({
        dimensions: [
          { name: REGION, title: "Region", cube: "orders", cubeTitle: "Orders" },
          { name: CHANNEL, title: "Channel", cube: "orders", cubeTitle: "Orders" },
        ],
      }),
  });
  const drawn = (year: string) => {
    const page: Page = {
      app: APP,
      inputs: { year },
      api,
      slotMap: {},
      datasets: new Map([["total", { state: "loaded", value: result([{ [REV]: 100 }]) }]]),
      weekStart: "monday",
      timezone: "America/New_York",
    };
    return (
      <PageProvider value={page}>
        <DriverTreeView component={TREE} />
      </PageProvider>
    );
  };
  const { rerender } = render(drawn("2026"));
  return {
    trends,
    pickYear: (year: string) => {
      rerender(drawn(year));
    },
  };
}

async function splitBy(node: string, dimension: string): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: `Split ${node} by dimension` }));
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${dimension}`) }));
}

/** Opens a slice's hover card, waits for this day under its trend, and closes the card. */
async function expectTrend(slice: string, day: string): Promise<void> {
  const card = await screen.findByRole("button", { name: new RegExp(`^${slice}`) });
  fireEvent.pointerEnter(card);
  await screen.findByText(/^(?:Mar|Jul) 1/);
  expect(screen.getByText(/^(?:Mar|Jul) 1/).textContent).toStartWith(day);
  fireEvent.pointerLeave(card);
  await waitFor(() => {
    expect(screen.queryByText(/^(?:Mar|Jul) 1/)).toBeNull();
  });
}

describe("a split's slices", () => {
  it("show their own trends when the node is split another way", async () => {
    const { trends } = show();
    await splitBy("Total", "Region");
    await expectTrend("East", "Mar 1");
    await splitBy("Total", "Channel");
    await expectTrend("Web", "Jul 1");
    await splitBy("Total", "Region");
    await expectTrend("East", "Mar 1");
    // Another card may open by itself on a slow machine, so count only this slice's reads.
    expect(trends.filter((slice) => slice === "East")).toHaveLength(1);
  });

  it("keep their own splits when a filter changes their order", async () => {
    const { pickYear } = show();
    await splitBy("Total", "Region");
    await splitBy("East", "Channel");
    await screen.findByRole("button", { name: "Clear split on East" });
    pickYear("2025");
    await screen.findByRole("button", { name: "Split West by dimension" });
    expect(screen.queryByRole("button", { name: "Clear split on West" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear split on East" })).not.toBeNull();
  });
});
