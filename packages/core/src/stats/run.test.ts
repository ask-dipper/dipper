import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { coverageReply, startFakeCube, type FakeCube } from "../cube/fake.ts";
import * as upstream from "../upstream.ts";
import * as native from "../cube/native-reader.ts";
import { runCommand } from "../registry.ts";
import * as customers from "./customers.ts";
import { analysisFixture, statisticsSandbox } from "./fixtures.ts";
import { AnalysisResult } from "./schema.ts";

const ContractCase = Type.Object({ request: Type.Unknown(), response: AnalysisResult });
const Contract = Type.Object({ trend: ContractCase, compare: ContractCase, drivers: ContractCase });
const fixture = new URL(
  "../../../data-core/tests/fixtures/statistics-contract.json",
  import.meta.url,
);
const contract: unknown = JSON.parse(readFileSync(fixture, "utf8"));
if (!Value.Check(Contract, contract)) {
  throw new Error("Invalid statistics contract fixture.");
}
const cases = contract;

/**
 * Customers a request and the most a statistic reads, smaller than Cube's 50,000 and 200,000,
 * which made a busy CI machine with coverage on take longer than the test's time limit.
 */
const SIZES = { sample: 2_000, page: 500 };
const { customerRows } = customers;
beforeEach(() => {
  vi.spyOn(customers, "customerRows").mockImplementation(async (query, selection, context) =>
    customerRows(query, selection, context, SIZES),
  );
});

let cube: FakeCube;
let context: Context;
let received: unknown[];
let reply: AnalysisResult;
const query = {
  measures: ["orders.count"],
  timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day" }],
};

beforeEach(async () => {
  cube = await startFakeCube();
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.amount", kind: "measure", type: "number" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  received = [];
  reply = analysisFixture();
  context = {
    person: {
      email: "sam@acme.com",
      role: "viewer",
      groups: ["everyone"],
      admin: false,
      support: false,
    },
    surface: { name: "cli" },
    cube: cube.cube,
    sandbox: statisticsSandbox(() => reply, received),
    timezone: "America/New_York",
    weekStart: "monday",
    repoDir: resolve("fixtures/client"),
    now: () => new Date("2026-11-11T17:00:00Z"),
  };
});
afterEach(() => {
  cube.close();
});

function series(
  days: readonly string[],
  { includeAmount = false, count }: { includeAmount?: boolean; count?: number } = {},
) {
  return {
    annotation: {
      measures: {
        "orders.count": { type: "number", title: "Orders" },
        ...(includeAmount ? { "orders.amount": { type: "number", title: "Amount" } } : {}),
      },
      dimensions: {},
      timeDimensions: {
        "orders.ordered_at.day": { type: "time", title: "Day", granularity: "day" },
      },
    },
    data: days.map((day, i) => ({
      "orders.count": count ?? i + 1,
      "orders.ordered_at.day": `${day}T00:00:00.000`,
      ...(includeAmount ? { "orders.amount": 12 } : {}),
    })),
  };
}

describe("statistics commands", () => {
  it("fetches governed data itself, excludes unfinished periods, and labels Analysis", async () => {
    const { request, response } = cases.trend;
    reply = response;
    const days = Array.from({ length: 9 }, (_, i) => `2026-11-${String(i + 3).padStart(2, "0")}`);
    cube.replies.push(series(days, { count: 3 }));
    const result = await runCommand("stats.trend", { query, value: "orders.count" }, context);
    expect(result).toMatchObject({
      ok: true,
      result: { ...response, warnings: ["Unfinished periods were left out."] },
    });
    expect(received).toEqual([request]);
  });
  it("holds the reads to their deadline, and not the calculation after them", async () => {
    const reading = new AbortController();
    vi.spyOn(upstream, "within").mockReturnValue(reading.signal);
    const days = Array.from({ length: 9 }, (_, i) => `2026-11-0${String(i + 1)}`);
    cube.replies.push(series(days));
    const sandbox = statisticsSandbox(() => {
      reading.abort();
      return reply;
    }, received);
    const result = await runCommand(
      "stats.trend",
      { query, value: "orders.count" },
      { ...context, sandbox },
    );
    expect(result).toMatchObject({ ok: true });
    expect(reading.signal.aborted).toBe(true);
    const late = await runCommand("stats.trend", { query, value: "orders.count" }, context);
    expect(late).toMatchObject({ ok: false });
  });
  it("uses the published cutoff rather than today for a direct series", async () => {
    cube.cubeMeta.set("orders", { sources: ["shopify.orders"] });
    const asOf = "2026-11-10T05:00:00Z";
    cube.replies.push(
      coverageReply({ "shopify.orders": asOf }),
      series(["2026-11-09", "2026-11-10"]),
    );
    const result = await runCommand("stats.trend", { query, value: "orders.count" }, context);
    expect(result).toMatchObject({
      ok: true,
      asOf,
      result: { warnings: ["Unfinished periods were left out."] },
    });
    expect(received).toMatchObject([{ rows: [{ "orders.count": 1 }] }]);
  });
  it.each([
    ["current", "published"],
    ["baseline", "published"],
    ["current", "unknown"],
    ["baseline", "unknown"],
  ])("does not certify periods from the %s summary with %s coverage", async (side, coverage) => {
    if (coverage === "published") {
      cube.cubeMeta.set("orders", { sources: ["shopify.orders"] });
    }
    const days = ["2026-11-09", "2026-11-10"];
    const summary = { usedPreAggregations: { totals: { lastUpdatedAt: 1 } } };
    const queue = () =>
      cube.replies.push(
        ...(coverage === "published"
          ? [coverageReply({ "shopify.orders": "2026-11-11T05:00:00Z" })]
          : []),
        { ...series(days), ...(side === "current" ? summary : {}) },
        { ...series(days), ...(side === "baseline" ? summary : {}) },
      );
    const input = { query, baseline: { ...query, filters: [] }, value: "orders.count" };
    queue();
    const refused = await runCommand("stats.compare", input, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const label = `The ${side} query`;
    expect(refused.ok ? "" : refused.error.message).toContain(label);
    expect(refused.ok ? "" : refused.error.message).toContain("includeIncomplete");
    expect(received).toEqual([]);
    cube.replies.length = 0;
    queue();
    const result = await runCommand(
      "stats.compare",
      { ...input, includeIncomplete: true },
      context,
    );
    expect(result).toMatchObject({ ok: true, asOf: null });
    const warnings =
      result.ok && Value.Check(AnalysisResult, result.result) ? result.result.warnings : [];
    const unverified = warnings.filter((warning) => warning.includes("cannot verify"));
    expect(unverified).toHaveLength(1);
    expect(unverified[0]).toContain(label);
    expect(received).toMatchObject([
      {
        rows: [{ "orders.count": 1 }, { "orders.count": 2 }],
        baseline: [{ "orders.count": 1 }, { "orders.count": 2 }],
      },
    ]);
  });
  it("refuses model-supplied numbers and inaccessible members before calculating", async () => {
    const supplied = await runCommand(
      "stats.trend",
      { query, value: "orders.count", rows: [1, 2, 3] },
      context,
    );
    expect(supplied).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    cube.members.set("finance", [{ name: "orders.margin", kind: "measure", type: "number" }]);
    const hidden = await runCommand(
      "stats.trend",
      { query: { ...query, measures: ["orders.margin"] }, value: "orders.margin" },
      context,
    );
    expect(hidden).toMatchObject({ ok: false, error: { code: "restricted" } });
    expect(received).toEqual([]);
  });
  it("refuses missing periods so a one-period lag cannot silently change duration", async () => {
    cube.replies.push(series(["2026-11-08", "2026-11-10"]));
    expect(
      await runCommand("stats.trend", { query, value: "orders.count" }, context),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(received).toEqual([]);
  });
  it("names the query and the periods with no row, and what to do instead", async () => {
    const baseline = { ...query, filters: [] };
    cube.replies.push(
      series(["2026-11-06", "2026-11-07", "2026-11-08"]),
      series(["2026-11-03", "2026-11-05", "2026-11-08"]),
    );
    const result = await runCommand(
      "stats.compare",
      { query, value: "orders.count", baseline },
      context,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(result.ok ? "" : result.error.message).toMatch(
      /^The baseline query has no row for 3 day periods: 2026-11-04, 2026-11-06, 2026-11-07\. .*not the same as a zero.*Use a longer period/,
    );
    expect(received).toEqual([]);
  });
  it("names the periods where the value is empty instead of calculating", async () => {
    const empty = series(["2026-11-07", "2026-11-08", "2026-11-09"]);
    cube.replies.push({
      ...empty,
      data: [
        { "orders.count": null, "orders.ordered_at.day": "2026-11-07T00:00:00.000" },
        { "orders.count": 2, "orders.ordered_at.day": "2026-11-08T00:00:00.000" },
        { "orders.count": null, "orders.ordered_at.day": "2026-11-09T00:00:00.000" },
      ],
    });
    const result = await runCommand("stats.trend", { query, value: "orders.count" }, context);
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(result.ok ? "" : result.error.message).toMatch(
      /^The query has no value for orders\.count in 2 day periods: 2026-11-07, 2026-11-09\. /,
    );
    expect(received).toEqual([]);
  });
  it("uses the app date comparison calendar and sends only the analyzed field on both sides", async () => {
    const { request, response } = cases.compare;
    reply = response;
    cube.replies.push(
      series(["2026-11-09", "2026-11-10"], { includeAmount: true }),
      series(["2025-11-10", "2025-11-11"], { includeAmount: true }),
    );
    const result = await runCommand(
      "stats.compare",
      {
        query: { ...query, measures: ["orders.count", "orders.amount"] },
        value: "orders.count",
        dates: { operator: "between", start: "2026-11-09", end: "2026-11-10" },
        comparison: "same_weekdays_last_year",
      },
      context,
    );
    expect(result).toMatchObject({ ok: true, result: response });
    expect(cube.queries).toEqual([
      expect.objectContaining({
        timeDimensions: [
          {
            dimension: "orders.ordered_at",
            granularity: "day",
            dateRange: ["2026-11-09", "2026-11-10"],
          },
        ],
      }),
      expect.objectContaining({
        timeDimensions: [
          {
            dimension: "orders.ordered_at",
            granularity: "day",
            dateRange: ["2025-11-10", "2025-11-11"],
          },
        ],
      }),
    ]);
    expect(received).toEqual([request]);
  });
  it("does not call Cube without a sandbox to calculate in", async () => {
    const { sandbox: _sandbox, ...without } = context;
    const noImage = await runCommand("stats.trend", { query, value: "orders.count" }, without);
    expect(noImage).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(JSON.stringify(noImage)).toContain("DIPPER_SANDBOX_IMAGE");
    const noRuntime = await runCommand(
      "stats.trend",
      { query, value: "orders.count" },
      { ...without, sandboxUnavailable: "no_runtime" },
    );
    expect(noRuntime).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(JSON.stringify(noRuntime)).toContain("DIPPER_SANDBOX_RUNTIME");
    expect(cube.queries).toEqual([]);
  });
});

it("sends the driver traits and nullable group without customer keys or unused fields", async () => {
  const { request, response } = cases.drivers;
  reply = response;
  const key = "customers.customer_key";
  const group = "customers.first_order_channel";
  const trait = "customers.order_count";
  const unused = "customers.days_since_last_order";
  cube.members.set("everyone", [
    { name: key, kind: "dimension", type: "string" },
    { name: group, kind: "dimension", type: "string" },
    { name: trait, kind: "dimension", type: "number" },
    { name: unused, kind: "dimension", type: "number" },
  ]);
  cube.replies.push({
    annotation: {
      measures: {},
      timeDimensions: {},
      dimensions: {
        [key]: { title: "Key", type: "string" },
        [group]: { title: "First order channel", type: "string" },
        [trait]: { title: "Orders", type: "number" },
        [unused]: { title: "Days since last order", type: "number" },
      },
    },
    data: [
      { [key]: "a".repeat(64), [group]: null, [trait]: 2, [unused]: 5 },
      { [key]: "b".repeat(64), [group]: "web", [trait]: 4, [unused]: 7 },
    ],
  });
  const result = await runCommand(
    "stats.drivers",
    {
      query: { dimensions: [key, group, trait, unused] },
      key,
      group,
      groupValue: null,
      traits: [trait],
    },
    context,
  );
  expect(result).toMatchObject({ ok: true, result: response });
  expect(received).toEqual([request]);
});

it("pages customer traits, reports a deterministic sample, and strips hashed keys", async () => {
  const key = "customers.customer_key";
  cube.members.set("everyone", [
    { name: key, kind: "dimension", type: "string" },
    { name: "customers.order_count", kind: "dimension", type: "number" },
  ]);
  for (let page = 0; page < 4; page += 1) {
    cube.replies.push({
      annotation: {
        measures: {},
        timeDimensions: {},
        dimensions: {
          [key]: { title: "Key", type: "string" },
          "customers.order_count": { title: "Orders", type: "number" },
        },
      },
      total: 2_500,
      data: Array.from({ length: 500 }, (_, i) => ({
        [key]: (page * 500 + i).toString(16).padStart(64, "0"),
        "customers.order_count": 2,
      })),
    });
  }
  const result = await runCommand(
    "stats.cluster",
    {
      query: { dimensions: [key, "customers.order_count"] },
      key,
      traits: ["customers.order_count"],
    },
    context,
  );
  expect(result).toMatchObject({
    ok: true,
    result: { warnings: [expect.stringContaining("a sample of 2,000 of 2,500 customers")] },
  });
  expect(cube.queries).toHaveLength(4);
  expect(cube.queries[3]).toMatchObject({ offset: 1_500, order: [[key, "asc"]] });
  expect(JSON.stringify(received)).not.toContain("customer_key");
});

it("keeps the customer total and missing traits when reading a page as columns", async () => {
  const key = "customers.customer_key";
  const trait = "customers.order_count";
  const dimensions = [key, trait];
  cube.members.set(
    "everyone",
    dimensions.map((name) => ({ name, kind: "dimension" })),
  );
  const annotation = {
    measures: {},
    timeDimensions: {},
    dimensions: {
      [key]: { type: "string", title: "Key" },
      [trait]: { type: "number", title: "Orders" },
    },
  };
  const ids = Array.from({ length: 1500 }, (_, i) => String(i).padStart(64, "0"));
  const total = 2000;
  const data = ids.map((id, i) => ({ [key]: id, [trait]: i === 0 ? null : i }));
  cube.replies.push({ annotation, data, total });
  const readTable = vi.fn(() => ({
    annotation: JSON.stringify(annotation),
    usedRollup: false,
    count: ids.length,
    fields: [JSON.stringify(ids), Float64Array.from(ids, (_, i) => (i === 0 ? Number.NaN : i))],
  }));
  const header = vi.spyOn(native, "readHeader").mockResolvedValue({ annotation, total });
  const reader = vi.spyOn(native, "nativeReader").mockReturnValue({
    readHeader: () => undefined,
    readTable,
    renderCsv: () => undefined,
  });
  try {
    const result = await customerRows({ dimensions }, { key, fields: [trait] }, context, {
      page: ids.length,
      sample: ids.length,
    });
    expect(readTable).toHaveBeenCalledTimes(1);
    expect(result.rows).toHaveLength(ids.length);
    expect(result.rows[0]).toEqual({ [trait]: null });
    expect(result.rows.at(-1)).toEqual({ [trait]: 1499 });
    expect(result.warnings[0]).toContain("a sample of 1,500 of 2,000 customers");
  } finally {
    reader.mockRestore();
    header.mockRestore();
  }
});

it("discards keys and unused values on each page but recognizes a key from an earlier page", async () => {
  const key = "customers.customer_key";
  const trait = "customers.order_count";
  const unused = "customers.days_since_last_order";
  const dimensions = [key, trait, unused];
  cube.members.set(
    "everyone",
    dimensions.map((name) => ({ name, kind: "dimension" })),
  );
  const page = (...ids: number[]) => ({
    annotation: {
      measures: {},
      timeDimensions: {},
      dimensions: {
        [key]: { type: "string", title: "Key" },
        [trait]: { type: "number", title: "Orders" },
        [unused]: { type: "number", title: "Days" },
      },
    },
    data: ids.map((id) => ({
      [key]: String(id).padStart(64, "0"),
      [trait]: id === 2 ? null : String(id),
      [unused]: "30",
    })),
    total: 3,
  });
  const read = async () =>
    customerRows({ dimensions }, { key, fields: [trait] }, context, { page: 2, sample: 4 });
  cube.replies.push(page(1, 2), page(3), page(1, 2), page(1));
  expect((await read()).rows).toEqual([{ [trait]: 1 }, { [trait]: null }, { [trait]: 3 }]);
  expect(await rejectionOf(read())).toMatchObject({ code: "invalid_input" });
});

it("rejects duplicate customer identities and a key used as a trait", async () => {
  const key = "customers.customer_key";
  const input = {
    query: { dimensions: [key, "customers.order_count"] },
    key,
    traits: ["customers.order_count"],
  };
  expect(await runCommand("stats.cluster", { ...input, traits: [key] }, context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  cube.members.set("everyone", [
    { name: key, kind: "dimension", type: "string" },
    { name: "customers.order_count", kind: "dimension", type: "number" },
  ]);
  const row = { [key]: "a".repeat(64), "customers.order_count": 1 };
  cube.replies.push({
    annotation: {
      measures: {},
      timeDimensions: {},
      dimensions: {
        [key]: { type: "string", title: "Key" },
        "customers.order_count": { type: "number", title: "Orders" },
      },
    },
    data: [row, row],
  });
  expect(await runCommand("stats.cluster", input, context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(received).toEqual([]);
});
