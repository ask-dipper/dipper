import type { FunctionResult } from "@dipper/core/browser";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { FunctionCard } from "./function-card.tsx";

const RESULT: FunctionResult = {
  label: "Custom calculation",
  function: "workspace.pause_ads",
  warnings: [],
  values: {},
  tables: {},
  ms: 12,
};

const changing = (requests: string[]): FunctionResult => ({
  ...RESULT,
  changes: { requests, code: "c0de", seen: "5een" },
});

describe("a function that changes other tools", () => {
  it("lists each change, and says none was sent", () => {
    render(<FunctionCard result={changing(["PATCH meta-ads/ads/1", "PATCH meta-ads/ads/2"])} />);
    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "PATCH meta-ads/ads/1",
      "PATCH meta-ads/ads/2",
    ]);
    expect(screen.getByText(/these 2 changes/u).textContent).toContain("Nothing has been sent");
  });

  it("says so when there is nothing to change", () => {
    render(<FunctionCard result={changing([])} />);
    expect(screen.getByText("It would change nothing in other tools now.")).toBeDefined();
  });

  it("says nothing of changes for a function that only works something out", () => {
    render(<FunctionCard result={RESULT} />);
    expect(screen.queryByText(/other tools|has been sent/u)).toBeNull();
  });
});
