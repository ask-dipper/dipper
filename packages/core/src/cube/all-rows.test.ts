// Reading every row of a query for SQL, against a fake Cube on this machine.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { runSql } from "../derived/run-sql.ts";
import { loadEveryRow, loadForSql, openForSql } from "./all-rows.ts";
import type { LoadRequest } from "./client.ts";
import { startFakeCube, type FakeCube } from "./fake.ts";

let fake: FakeCube;
beforeAll(async () => {
  fake = await startFakeCube();
});
afterAll(() => {
  fake.close();
});
beforeEach(() => {
  fake.replies.length = 0;
  fake.queries.length = 0;
  fake.members.set("everyone", [
    { name: "orders.net_revenue", kind: "measure", aggType: "sum" },
    { name: "orders.channel", kind: "dimension" },
  ]);
});

const request = {
  query: { measures: ["orders.net_revenue"], dimensions: ["orders.channel"] },
  groups: ["everyone"],
  timezone: "America/New_York",
  modelGroups: async () => Promise.resolve(["everyone"]),
};

function numberOf(query: unknown, key: string): number | undefined {
  const value: unknown = typeof query === "object" && query !== null ? Reflect.get(query, key) : 0;
  return typeof value === "number" ? value : undefined;
}

/** A Cube with `count` rows, which answers each load with the rows its limit and offset ask for. */
function serve(count: number, loads = 30): void {
  const answer = (query: unknown): Record<string, unknown> => {
    const offset = numberOf(query, "offset") ?? 0;
    const length = Math.max(0, Math.min(numberOf(query, "limit") ?? count, count - offset));
    return {
      ...(typeof query === "object" && query !== null && "total" in query && query.total === true
        ? { total: count }
        : {}),
      annotation: {
        measures: { "orders.net_revenue": { title: "Net revenue", type: "number" } },
        dimensions: { "orders.channel": { title: "Channel", type: "string" } },
        timeDimensions: {},
      },
      data: Array.from({ length }, (_, index) => ({
        "orders.channel": `c${String(offset + index)}`,
        "orders.net_revenue": String(offset + index),
      })),
    };
  };
  fake.replies.push(...Array.from({ length: loads }, () => answer));
}

describe("opening a query for SQL", () => {
  it("leaves the fixed-order pages for DuckDB to consume and keeps the initial total", async () => {
    serve(25_001);
    const input = await openForSql(fake.cube, request, { total: true, pageSize: 10_000 });
    expect(input.total).toBe(25_001);
    expect(input).not.toHaveProperty("rows");
    expect(fake.queries).toHaveLength(1);
    const result = await runSql(
      input,
      "SELECT count(*) AS n, sum(orders_net_revenue) AS s FROM result",
    );
    expect(result.rows).toEqual([{ n: 25_001, s: 312_512_500 }]);
    expect(fake.queries.slice(1)).toMatchObject([
      { offset: 0, order: [["orders.channel", "asc"]] },
      { offset: 10_000 },
      { offset: 20_000 },
    ]);
  });

  it("refuses overflow on a later page before even preparing the SELECT", async () => {
    serve(22_000);
    const input = await openForSql(fake.cube, request, { maxRows: 20_000, pageSize: 10_000 });
    const running = runSql(input, "not a SELECT");
    expect(await rejectionOf(running)).toMatchObject({ code: "invalid_input" });
    expect((await rejectionOf(running)).message).toMatch("would leave some out");
    expect(fake.queries.at(-1)).toMatchObject({ offset: 20_000, limit: 1 });
  });

  it("cannot silently run SQL over an already consumed stream", async () => {
    serve(10_050);
    const input = await openForSql(fake.cube, request);
    const sql = "SELECT count(*) AS n FROM result";
    expect((await runSql(input, sql)).rows).toEqual([{ n: 10_050 }]);
    expect((await rejectionOf(runSql(input, sql))).message).toMatch("already");
  });

  it("never applies the first page's columns to a different schema", async () => {
    serve(20_000, 2);
    fake.replies.push({
      annotation: {
        measures: { "orders.net_revenue": { title: "Net revenue", type: "number" } },
        dimensions: {},
        timeDimensions: {},
      },
      data: [{ "orders.net_revenue": "9" }],
    });
    const input = await openForSql(fake.cube, request, { pageSize: 10_000 });
    const running = runSql(input, "SELECT count(*) FROM result");
    expect(await rejectionOf(running)).toMatchObject({ code: "upstream" });
    expect((await rejectionOf(running)).message).toMatch("columns");
  });
});

describe("loadForSql", () => {
  it("stops as soon as a comparison's ranges together cross the SQL row limit", async () => {
    serve(25_000);
    const budget = { remaining: 15_000 };
    const options = { budget, pageSize: 5_000 };
    const ranges = await Promise.all([
      loadForSql(fake.cube, request, options),
      loadForSql(fake.cube, request, options),
    ]);
    expect(ranges.some((range) => range.truncated)).toBe(true);
    expect(fake.queries.length).toBeLessThanOrEqual(7);
    expect(ranges.flatMap((range) => range.rows).length).toBeLessThanOrEqual(15_000);
  });

  it("counts small ranges once and never shares limits between requests", async () => {
    serve(10, 3);
    const budget = { remaining: 10 };
    expect((await loadForSql(fake.cube, request, { budget })).truncated).toBe(false);
    expect((await loadForSql(fake.cube, request, { budget })).truncated).toBe(true);
    expect((await loadForSql(fake.cube, request)).truncated).toBe(false);
  });

  it("reads a query within a page's row limit in one request, in Cube's own order", async () => {
    serve(10_000);
    const result = await loadForSql(fake.cube, request);
    expect(result.rows).toHaveLength(10_000);
    expect(result.truncated).toBe(false);
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0]).not.toHaveProperty("order");
  });

  it("reads every row of a longer query, a page at a time in a fixed order", async () => {
    serve(25_000);
    const result = await loadForSql(fake.cube, request, { pageSize: 10_000 });
    expect(result.truncated).toBe(false);
    expect(result.rows.map((row) => row["orders.net_revenue"])).toEqual(
      Array.from({ length: 25_000 }, (_, index) => index),
    );
    const order = [["orders.channel", "asc"]];
    expect(fake.queries.slice(1)).toMatchObject([
      { limit: 10_000, offset: 0, order },
      { limit: 10_000, offset: 10_000, order },
      { limit: 10_000, offset: 20_000, order },
    ]);
  });

  it("stops at the most rows SQL reads and says rows are left out", async () => {
    serve(25_000);
    const result = await loadForSql(fake.cube, request, { maxRows: 20_000, pageSize: 15_000 });
    expect(result.rows).toHaveLength(20_000);
    expect(result.truncated).toBe(true);
    // One row past the most says there are more, and no page after it is read.
    expect(fake.queries.slice(1)).toMatchObject([
      { limit: 15_000, offset: 0 },
      { limit: 5001, offset: 15_000 },
    ]);
  });

  it("keeps the first read's total when paging and dropping the overflow row", async () => {
    serve(25_000);
    const result = await loadForSql(fake.cube, request, {
      total: true,
      maxRows: 15_000,
      pageSize: 10_000,
    });
    expect(result.total).toBe(25_000);
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(15_000);
    expect(fake.queries[0]).toHaveProperty("total", true);
    for (const page of fake.queries.slice(1)) {
      expect(page).not.toHaveProperty("total");
    }
  });

  it("stops at the query's own limit, which leaves nothing out", async () => {
    serve(25_000);
    const limited = { ...request, query: { ...request.query, limit: 12_000 } };
    const result = await loadForSql(fake.cube, limited, { pageSize: 10_000 });
    expect(result.rows).toHaveLength(12_000);
    expect(result.truncated).toBe(false);
  });

  it("fails once reading has taken longer than its time limit", async () => {
    serve(25_000, 1);
    fake.replies.push({ delayMs: 500 });
    expect(await rejectionOf(loadForSql(fake.cube, request, { timeLimitMs: 100 }))).toMatchObject({
      code: "upstream",
      message:
        "Reading the rows for the SQL took longer than 0.1 seconds. Narrow the query, or group it more coarsely.",
    });
  });
});

it.each([false, true])("refuses paged personal data with explicit sort %s", async (explicit) => {
  fake.members.set("everyone", [
    { name: "orders.private_channel", kind: "dimension", meta: { pii: true } },
  ]);
  const personal: LoadRequest = {
    ...request,
    query: {
      dimensions: ["orders.private_channel"],
      ...(explicit ? { order: [["orders.private_channel", "asc"]] } : {}),
    },
  };
  expect(await rejectionOf(loadEveryRow(fake.cube, personal))).toMatchObject({
    code: "restricted",
    message: explicit
      ? "You can't filter or sort by orders.private_channel. It is personal data, which only people with the pii scope see."
      : "Rows grouped by personal data can't be downloaded or paged for SQL without the pii scope.",
  });
  expect(fake.queries).toEqual([]);
});
