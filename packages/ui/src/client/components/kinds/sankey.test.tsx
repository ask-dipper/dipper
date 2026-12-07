// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { SankeyChart } from "@dipper/charts";
import { fireEvent, screen, within } from "@testing-library/react";

import type { App, DatasetResult, SankeyComponent } from "@dipper/core/browser";
import { renderComponent } from "../../../../test/client/components/page.tsx";
// happy-dom does not measure CSS boxes. Supply only the plot size; use the real marks and descriptions.
vi.mock(import("@dipper/charts"), async (importOriginal) => {
  const charts = await importOriginal();
  return {
    ...charts,
    SankeyChart: (props: ComponentProps<typeof SankeyChart>) => (
      <charts.SankeyPlot {...props} width={560} height={270} />
    ),
  };
});
const stages = ["First", "Second"];
const row = { a: "First", b: "Blue", c: "Second", d: "Rust", n: 3 };
function tile(rows: DatasetResult["current"]["rows"], truncated = false) {
  const component: SankeyComponent = {
    id: "flow",
    type: "sankey",
    dataset: "pairs",
    stages,
    source_stage: "a",
    source: "b",
    target_stage: "c",
    target: "d",
    value: "n",
    unit: "pairs",
    labels: { n: "color pairs" },
  };
  const app: App = {
    id: "sales",
    title: "Sales",
    layout: { fill: component },
    datasets: { pairs: { measures: ["pairs.count"] } },
  };
  renderComponent(app, component, {
    pairs: {
      columns: Object.keys(row).map((name) => ({
        name,
        title: name,
        type: name === "n" ? "number" : "string",
      })),
      current: { rows, dates: null, truncated },
      note: null,
      comparison: null,
    },
  });
}
it("shows the same endpoints, counts and unit on keyboard focus and in the transition table", () => {
  tile([row, row, { ...row, b: "Cream", n: 1 }]);
  const bands = within(
    screen.getByRole("group", { name: "Transitions between stages" }),
  ).getAllByRole("img");
  const descriptions = bands.map((band) => {
    expect(band.getAttribute("tabindex")).toBe("0");
    fireEvent.focus(band);
    const label = band.getAttribute("aria-label");
    const popup = screen.getByRole("tooltip");
    const fields = within(popup)
      .getAllByRole("term")
      .map((term) => term.textContent);
    const values = within(popup)
      .getAllByRole("definition")
      .map((cell) => cell.textContent);
    expect(fields).toEqual(["First", "Second", "color pairs"]);
    expect(label).toBe(
      `${fields[0] ?? ""}: ${values[0] ?? ""} → ${fields[1] ?? ""}: ${values[1] ?? ""}. ${fields[2] ?? ""}: ${values[2] ?? ""}`,
    );
    expect(popup.closest("svg")).toBeNull();
    expect(band.querySelector("title")).toBeNull();
    return label;
  });
  expect(descriptions).toEqual([
    "First: Blue → Second: Rust. color pairs: 6",
    "First: Cream → Second: Rust. color pairs: 1",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
  const unit = screen.getByRole("columnheader", { name: "color pairs" }).textContent;
  const read = screen
    .getAllByRole("row")
    .slice(1)
    .map((tr) => {
      const [a, b, n] = within(tr)
        .getAllByRole("cell")
        .map((td) => td.textContent);
      return `${a ?? ""} → ${b ?? ""}. ${unit}: ${n ?? ""}`;
    });
  expect(read).toEqual(descriptions);
});
it("refuses invalid counts", () => {
  tile([{ ...row, n: -1 }]);
  expect(screen.getByRole("alert").textContent).toContain("Row 1");
});
it("warns on partial counts", async () => {
  tile([row], true);
  expect(await screen.findByText(/Partial transition/)).toBeDefined();
});
