// A tile says when a Python function worked out what it shows (concept/datasets.md#function-datasets).
import { render } from "@testing-library/react";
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
  analysis: { label: "Analysis", warnings: ["Unfinished periods were left out."] },
};

it("marks a worked-out number Analysis in the title bar, and no other number", () => {
  expect(tile(WORKED_OUT)).toContain("Analysis");
  expect(tile(TOTALS)).not.toContain("Analysis");
});

it("marks a card with no title bar under its body, with the function's warnings", () => {
  expect(tile(WORKED_OUT, true)).toContain("AnalysisUnfinished periods were left out.");
});
