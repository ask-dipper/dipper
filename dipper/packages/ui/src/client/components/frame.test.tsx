// A tile says when a Python function worked out what it shows (concept/datasets.md#function-datasets).
import { render } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { DatasetResult } from "@dipper/core/browser";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { TOTALS } from "../../../stories/sample.ts";
import { Frame } from "./frame.tsx";

const tile = (value: DatasetResult, bare = false): string | null =>
  render(
    <SamplePage datasets={{ totals: { state: "loaded", value } }}>
      <Frame id="rev" title="Net Revenue" dataset="totals" bare={bare}>
        12
      </Frame>
    </SamplePage>,
  ).container.textContent;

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
