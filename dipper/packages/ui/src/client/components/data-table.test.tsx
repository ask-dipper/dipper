// A table in a PDF or PNG, which can't scroll to the rows it leaves out.
import type { Component, DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { TOTALS, WEEKLY_SALES } from "../../../stories/sample.ts";
import { PageProvider, usePage } from "../page.ts";
import { DataTable } from "./data-table.tsx";
import { TableView } from "./kinds/table.tsx";

const [COLUMN] = TOTALS.columns;
if (COLUMN === undefined) {
  throw new Error("The sample totals have no column.");
}
const { name } = COLUMN;
const rows = (count: number, truncated = false): DatasetResult => ({
  ...TOTALS,
  current: {
    ...TOTALS.current,
    truncated,
    rows: Array.from({ length: count }, (_, index) => ({ [name]: index })),
  },
});
/** Draws a table of one column, and gives a press of its header that reads the cells back. */
const sorted = (type: "number" | "string", values: readonly (number | string | null)[]) => {
  const { container } = render(
    <DataTable
      result={{
        ...TOTALS,
        columns: [{ name, title: "Value", type }],
        current: { ...TOTALS.current, rows: values.map((value) => ({ [name]: value })) },
      }}
      fileRows={30}
    />,
  );
  const press = () => {
    fireEvent.click(screen.getByRole("button", { name: "Value" }));
    const cells = container.querySelectorAll("tbody tr:not([data-sizer]) td");
    return Array.from(cells, (cell) => cell.textContent);
  };
  return { press };
};

// Rows are drawn by the height of the box that scrolls, and this DOM lays nothing out.
beforeEach(() => {
  Object.defineProperty(HTMLDivElement.prototype, "clientHeight", {
    configurable: true,
    value: 1000,
  });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLDivElement.prototype, "clientHeight");
});

const TABLE: Extract<Component, { type: "table" }> = {
  id: "orders",
  type: "table",
  dataset: "totals",
  at: { x: 0, y: 0, w: 12, h: 12 },
};

function InFile({ saved }: { readonly saved: boolean }) {
  const page = usePage();
  return (
    <PageProvider value={{ ...page, fileRows: 30, saved }}>
      <TableView component={TABLE} />
    </PageProvider>
  );
}

const drawn = (value: DatasetResult, saved = false) =>
  render(
    <SamplePage app={WEEKLY_SALES} datasets={{ totals: { state: "loaded", value } }}>
      <InFile saved={saved} />
    </SamplePage>,
  ).container;

it("draws every row a file has room for, and says how many it leaves out", () => {
  const long = drawn(rows(1234));
  expect(long.textContent).toContain(
    "Showing the first 30 of 1,234 rows. Download the CSV for all of them.",
  );
  const cut = drawn(rows(1234, true));
  expect(cut.textContent).toContain("Showing the first 30 rows. Download the CSV for all of them.");
  const saved = drawn(rows(1234, true), true);
  expect(saved.textContent).toContain(
    "Showing the first 30 rows. The CSV has the first 1,234, and there are more.",
  );
});

it("sorts empty cells last in both directions, not as zero", () => {
  const { press } = sorted("number", [5, null, -3, 0]);
  expect(press()).toEqual(["5", "0", "-3", "–"]);
  expect(press()).toEqual(["-3", "0", "5", "–"]);
});

it("sorts text by letter whatever its case, and whatever its first ten rows hold", () => {
  const { press } = sorted("string", [
    ...Array.from({ length: 10 }, () => null),
    "pear",
    "Zoe",
    "apple",
  ]);
  const first = press();
  const words = (first[0] === "apple" ? first : press()).slice(0, 3);
  expect(words).toEqual(["apple", "pear", "Zoe"]);
});
