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

it("charts every hour, and sees two rows of one day, whatever the server's time zone", async () => {
  const over = async (...times: string[]) =>
    show(
      { chart: { type: "line", x: "at", y: ["revenue"] } },
      {
        columns: [
          { name: "at", title: "At", type: "time" },
          { name: "revenue", title: "Revenue", type: "number" },
        ],
        rows: times.map((at) => ({ at, revenue: 1 })),
      },
    );
  // New York, where tests run, has no 2 AM on this day.
  expect(await over("2026-03-08T02:00:00.000", "2026-03-08T03:00:00.000")).toMatchObject({
    ok: true,
  });
  expect(await over("2026-03-08", "2026-03-08 00:00:00")).toMatchObject({
    ok: false,
    error: { message: matching(/share the same chart position/) },
  });
});
