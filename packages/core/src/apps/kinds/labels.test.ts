import { describe, expect, it } from "bun:test";
import { withLabels } from "@dipper/contracts";

const share = { name: "share", title: "share", type: "number" as const };
const revenue = {
  name: "sales.net_revenue",
  title: "Sales Net Revenue",
  shortTitle: "Net Revenue",
  type: "number" as const,
  format: "currency",
};

describe("a table's column labels", () => {
  it("heads a column with the table's label, and leaves the others and the rest of it alone", () => {
    expect(withLabels([share, revenue], { share: "Share of revenue" })).toEqual([
      { ...share, title: "Share of revenue", shortTitle: "Share of revenue" },
      revenue,
    ]);
    expect(withLabels([share], undefined)).toEqual([share]);
  });
});
