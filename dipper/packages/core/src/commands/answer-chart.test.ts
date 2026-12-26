import { expect, it } from "bun:test";
import type { ChartResult } from "../apps/answer.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";

const fake = fakeCube();
const TABLE: ChartResult["table"] = {
  columns: [
    { name: "group", title: "Group", type: "string" },
    { name: "revenue", title: "Revenue", type: "number" },
  ],
  rows: [
    { group: "Regulars", revenue: 120 },
    { group: "Regulars", revenue: 80 },
    { group: null, revenue: null },
  ],
  truncated: false,
};
const HOW = "Groups customers by how often they order.";
const AS_OF = "2026-11-02T09:00:00Z";

/** Runs answer.chart in a conversation whose result q3f9a1 is this one. */
async function show(input: object, saved: Partial<ChartResult["table"]> = {}) {
  const result = { table: { ...TABLE, ...saved }, asOf: AS_OF, note: "Check the groups." };
  const context = {
    ...fake.as("sam@acme.com", "fixtures/client"),
    chartResult: async (ref: string) => Promise.resolve(ref === "q3f9a1" ? result : undefined),
  };
  const request = { line: "Customer groups", how: HOW, source: { ref: "q3f9a1" }, ...input };
  return runCommand("answer.chart", request, context);
}
const table = { type: "table", title: "Groups" };

it("shows every row of a saved result as a table", async () => {
  expect(await show({ chart: table })).toMatchObject({
    ok: true,
    result: {
      analysis: { grouping: [] },
      app: { layout: { fill: { ...table, dataset: "answer" } } },
      result: {
        columns: TABLE.columns,
        current: { rows: TABLE.rows },
        note: "Check the groups.",
        ungoverned: { how: [HOW], warnings: ["Check the groups."] },
      },
    },
    asOf: AS_OF,
  });
});

it("shows an empty table, since nothing found is an answer, but no empty chart", async () => {
  expect(await show({ chart: table }, { rows: [] })).toMatchObject({ ok: true });
  const bar = { type: "bar", x: "group", y: ["revenue"] };
  expect(await show({ chart: bar }, { rows: [] })).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: "A chart needs at least one saved row." },
  });
});

it("refuses typed rows, cohorts, and a name with no result", async () => {
  const cohorts = { selected: "Regulars", population: "Everyone" };
  const source = { table: TABLE };
  expect(await show({ chart: table, source })).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: matching(/Name one with ref/) },
  });
  expect(await show({ chart: table, cohorts })).toMatchObject({
    error: { code: "invalid_input", message: matching(/Cohorts are for line and bar charts/) },
  });
  expect(await show({ chart: table, source: { ref: "q00000" } })).toMatchObject({
    error: { code: "not_found" },
  });
});

const RATES: ChartResult["table"] = {
  columns: [
    { name: "rate", title: "Rate", type: "number", format: "percent" },
    { name: "orders", title: "Orders", type: "number" },
    { name: "product", title: "Product", type: "string" },
    { name: "reason", title: "Reason", type: "string" },
    { name: "trailing_rate", title: "Trailing rate", type: "number" },
  ],
  rows: [{ product: "Quilt", reason: "Too small", rate: 0.12, trailing_rate: 0.08, orders: 40 }],
  truncated: false,
};
const closing = { type: "table", skill: "returns-check" };

it("shows a skill's closing table with just the columns the skill declares, in its order", async () => {
  expect(await show({ chart: closing }, RATES)).toMatchObject({
    ok: true,
    result: {
      result: {
        columns: [
          { name: "product" },
          { name: "reason" },
          { name: "rate", title: "Rate", format: "percent" },
          { name: "trailing_rate" },
        ],
        current: {
          rows: [{ product: "Quilt", reason: "Too small", rate: 0.12, trailing_rate: 0.08 }],
        },
      },
    },
  });
  expect(await show({ chart: closing }, { ...RATES, rows: [] })).toMatchObject({ ok: true });
});

it("refuses a skill's table with a column missing or a value of the wrong kind", async () => {
  const [row] = RATES.rows;
  const cases: [Partial<ChartResult["table"]>, RegExp][] = [
    [{ columns: RATES.columns.slice(1) }, /no column named rate\. See the output/],
    [{ rows: [{ ...row, rate: "12%" }] }, /In row 1, rate must be a number\./],
    [{ rows: [{ ...row, reason: null }] }, /In row 1, reason is missing\./],
  ];
  for (const [change, why] of cases) {
    expect(await show({ chart: closing }, { ...RATES, ...change })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(why) },
    });
  }
  expect(await show({ chart: { ...closing, skill: "weekly-review" } }, RATES)).toMatchObject({
    error: { message: matching(/declares no output/) },
  });
  expect(await show({ chart: { ...closing, skill: "no-such" } }, RATES)).toMatchObject({
    error: { code: "not_found" },
  });
});
