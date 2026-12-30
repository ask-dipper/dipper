// A table in a PDF or PNG, which can't scroll to the rows it leaves out.
import type { App, Component, DatasetResult } from "@dipper/core/browser";
import { render } from "@testing-library/react";
import { expect, it } from "bun:test";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { TOTALS, WEEKLY_SALES } from "../../../stories/sample.ts";
import { PageProvider, usePage } from "../page.ts";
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

const drawn = (value: DatasetResult, saved = false, app: App = WEEKLY_SALES) =>
  render(
    <SamplePage app={app} datasets={{ totals: { state: "loaded", value } }}>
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

it("doesn't send a person to a calculated dataset's CSV, which is refused when rows are cut", () => {
  const app: App = {
    ...WEEKLY_SALES,
    datasets: { totals: { source: "derived", sql: "SELECT 1 AS n" } },
  };
  const { textContent } = drawn(rows(1234, true), false, app);
  expect(textContent).toContain("Showing the first 30 rows. Narrow it to see others.");
  expect(textContent).not.toContain("CSV");
});

it("says nothing about a table that fits", () => {
  expect(drawn(rows(30)).textContent).not.toContain("Showing the first");
});
