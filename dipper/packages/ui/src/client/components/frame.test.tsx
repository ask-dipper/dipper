// A tile says when a Python function worked out what it shows (concept/datasets.md#function-datasets).
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { App, DatasetResult } from "@dipper/core/browser";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { TOTALS, WEEKLY_SALES } from "../../../stories/sample.ts";
import { Frame } from "./frame.tsx";

const tile = (value: DatasetResult, bare = false): string | null =>
  render(
    <SamplePage datasets={{ totals: { state: "loaded", value } }}>
      <Frame id="rev" title="Net Revenue" dataset="totals" bare={bare}>
        12
      </Frame>
    </SamplePage>,
  ).container.textContent;

const CUT = { ...TOTALS, current: { ...TOTALS.current, truncated: true } };

it("sends a person to the CSV for every row only where the CSV has them", () => {
  expect(tile(CUT)).toContain("Showing the first 10,000 rows. Download the CSV for all of them.");
  const derived: App = {
    ...WEEKLY_SALES,
    datasets: { totals: { source: "derived", sql: "SELECT 1 AS n" } },
  };
  const { container } = render(
    <SamplePage app={derived} datasets={{ totals: { state: "loaded", value: CUT } }}>
      <Frame id="rev" dataset="totals">
        12
      </Frame>
    </SamplePage>,
  );
  expect(container.textContent).toContain(
    "Showing the first 10,000 rows. Narrow it to see others.",
  );
});

it("says which line has no number in the data it reads", () => {
  const app: App = {
    ...WEEKLY_SALES,
    layout: [
      {
        ...{ id: "rev", type: "bar", dataset: "totals", y: ["sales.net_revenue"] },
        reference_lines: [{ value: { field: "goal" }, label: "Target" }],
        at: { x: 0, y: 0, w: 12, h: 12 },
      },
    ],
  };
  const { container } = render(
    <SamplePage app={app} datasets={{ totals: { state: "loaded", value: TOTALS } }}>
      <Frame id="rev" dataset="totals">
        12
      </Frame>
    </SamplePage>,
  );
  expect(container.textContent).toContain(
    "The line Target has no value: dataset totals has no number for goal.",
  );
});

const WORKED_OUT: DatasetResult = {
  ...TOTALS,
  ungoverned: { how: ["Adds up both shops."], warnings: ["Unfinished periods were left out."] },
};

it("marks a worked-out number as a custom calculation in the title bar, and no other number", () => {
  expect(tile(WORKED_OUT)).toContain("Custom calculation");
  expect(tile(TOTALS)).not.toContain("Custom calculation");
});

it("marks a card with no title bar under its body", () => {
  expect(tile(WORKED_OUT, true)).toContain("Custom calculation");
});

it("opens the mark to how the number was worked out, with the function's warnings", async () => {
  tile(WORKED_OUT);
  fireEvent.focus(screen.getByRole("button", { name: "Custom calculation" }));
  expect(await screen.findByText("Adds up both shops.")).toBeTruthy();
  expect(screen.getByText("Unfinished periods were left out.")).toBeTruthy();
});
