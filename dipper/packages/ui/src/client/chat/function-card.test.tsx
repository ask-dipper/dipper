import type { FunctionResult } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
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
  changes: { requests, code: "c0de" },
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

  it("says when what follows depends on a reply", () => {
    const changes = { requests: ["shop POST /orders"], code: "c0de" };
    render(<FunctionCard result={{ ...RESULT, changes: { ...changes, waits: true } }} />);
    expect(screen.getByText(/depends on what the tool answers/u)).toBeDefined();
  });

  it("says so when there is nothing to change", () => {
    render(<FunctionCard result={changing([])} />);
    expect(screen.getByText("It would change nothing in other tools now.")).toBeDefined();
  });
});

it("says when a table it shows left rows out", () => {
  const column = { name: "day", title: "Day", type: "string" as const };
  const tables = {
    days: { columns: [column], rows: [{ day: "Monday" }], truncated: true },
  };
  render(<FunctionCard result={{ ...RESULT, tables }} />);
  fireEvent.click(screen.getByText("How this was worked out"));
  expect(screen.getByText("Shows 1 row. The rest were left out.")).toBeDefined();
});
