// A tile says when a Python function worked out what it shows (concept/datasets.md#function-datasets).
import { render } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { DatasetResult } from "@dipper/core/browser";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { TOTALS } from "../../../stories/sample.ts";
import { Frame } from "./frame.tsx";

const tile = (value: DatasetResult): string | null =>
  render(
    <SamplePage datasets={{ totals: { state: "loaded", value } }}>
      <Frame id="rev" title="Net Revenue" dataset="totals">
        12
      </Frame>
    </SamplePage>,
  ).container.textContent;

it("marks a worked-out number Analysis, with its warnings, and no other number", () => {
  const warnings = ["Unfinished periods were left out."];
  const marked = tile({ ...TOTALS, analysis: { label: "Analysis", warnings } });
  expect(marked).toContain("AnalysisUnfinished periods were left out.");
  expect(tile(TOTALS)).not.toContain("Analysis");
});
