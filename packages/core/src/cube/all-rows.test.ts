// Reading every row of a query for SQL, against a fake Cube on this machine.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadEveryRow, loadForSql } from "./all-rows.ts";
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

describe("loadForSql", () => {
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
    await expect(loadForSql(fake.cube, request, { timeLimitMs: 100 })).rejects.toMatchObject({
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
  await expect(loadEveryRow(fake.cube, personal)).rejects.toMatchObject({
    code: "restricted",
    message: explicit
      ? "You can't filter or sort by orders.private_channel. It is personal data, which only people with the pii scope see."
      : "Rows grouped by personal data can't be downloaded or paged for SQL without the pii scope.",
  });
  expect(fake.queries).toEqual([]);
});
