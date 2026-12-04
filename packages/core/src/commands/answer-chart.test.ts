import { describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import type { QueryResult } from "../cube/schema.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { fakeCube } from "../test/fake-cube.ts";

const table: QueryResult = {
  columns: [
    { name: "week", title: "Week", type: "time" },
    { name: "paid", title: "Paid search", type: "number", format: "percent" },
    { name: "all", title: "All channels", type: "number", format: "percent" },
  ],
  rows: [
    { week: "2026-10-05", paid: 0.21541, all: 0.1012 },
    { week: "2026-10-12", paid: null, all: 0.1103 },
  ],
  truncated: false,
};
const input = {
  line: "Return rate by week in October, paid search and all channels.",
  source: { table },
  chart: { type: "line", x: "week", y: ["paid", "all"] },
  cohorts: { selected: "paid", population: "all" },
};
const fake = fakeCube();
const chat = () =>
  testContext({
    person: {
      email: "sam@acme.com",
      role: "viewer",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    cube: fake.cube,
    repoDir: "/nowhere",
    surface: { name: "chat" },
  });

const chart = async (request: unknown) => runCommand("answer.chart", request, chat());

describe("answer.chart", () => {
  it("draws explicit computed values without a runnable dataset", async () => {
    const result = await chart(input);
    expect(result).toMatchObject({
      ok: true,
      result: {
        line: input.line,
        analysis: { grouping: ["week"] },
        app: { layout: { fill: { ...input.chart, strokes: { all: "dashed" } } } },
        result: { columns: table.columns, current: { rows: table.rows, truncated: false } },
      },
    });
    expect(result).not.toHaveProperty("result.app.datasets");
  });

  it("draws retained rows without recomputing them and keeps their freshness", async () => {
    const context = {
      ...chat(),
      chartResult: async () => Promise.resolve({ table, asOf: "2026-10-31T00:00:00Z" }),
    };
    const request = { ...input, source: { ref: "q12345" } };
    await expect(runCommand("answer.chart", request, context)).resolves.toMatchObject({
      ok: true,
      asOf: "2026-10-31T00:00:00Z",
      result: { result: { current: { rows: table.rows } } },
    });
    await expect(chart(request)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it.each([
    { ...input, source: { table: { ...table, rows: [] } } },
    { ...input, source: { table: { ...table, rows: [...table.rows, ...table.rows] } } },
    { ...input, source: { table: { ...table, rows: [{ ...table.rows[0], all: "unknown" }] } } },
    { ...input, source: { table: { ...table, rows: Array(10_001).fill(table.rows[0]) } } },
    { ...input, chart: { ...input.chart, y: ["absent"] } },
    { ...input, chart: { ...input.chart, y: ["paid"] } },
  ])("rejects data or encodings that would lose the original result (%#)", async (request) => {
    await expect(chart(request)).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses to merge categories that can no longer be distinguished after masking", async () => {
    const result = {
      ...table,
      columns: [...table.columns, { name: "group", title: "Group", type: "string" }],
      rows: [
        { week: "2026-10-05", paid: 0.2, group: "selected@example.com" },
        { week: "2026-10-05", paid: 0.3, group: "other@example.com" },
      ],
    };
    await expect(
      chart({
        line: input.line,
        source: { table: result },
        chart: { ...input.chart, y: ["paid"], by: "group" },
      }),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("draws grouped bars for categories, with stable separate colors for the cohort labels", async () => {
    const result = {
      ...table,
      columns: [...table.columns, { name: "group", title: "Group", type: "string" }],
      rows: [
        { week: "2026-10-05", paid: 0.2, group: "Selected" },
        { week: "2026-10-05", paid: 0.3, group: "Population" },
      ],
    };
    await expect(
      chart({
        ...input,
        source: { table: result },
        chart: { type: "bar", x: "week", y: ["paid"], by: "group" },
        cohorts: { selected: "Selected", population: "Population" },
      }),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        analysis: { grouping: ["week", "group"] },
        app: { layout: { fill: { type: "bar", colors: { Selected: 1, Population: 2 } } } },
        result: { current: { rows: result.rows } },
      },
    });
  });

  it("is not available outside Dipper chat", async () => {
    const surfaces = [
      { name: "cli" },
      { name: "web", via: "session" },
      { name: "sandbox" },
      { name: "mcp" },
    ] satisfies Context["surface"][];
    for (const surface of surfaces) {
      const result = await runCommand("answer.chart", input, { ...chat(), surface });
      expect(result).toMatchObject({ ok: false, error: { code: "unknown_command" } });
    }
  });
});
