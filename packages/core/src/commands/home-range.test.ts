// home.set's range, both of its choices together, and what they change in home.metric.list and
// home.metric.run, with a fake Cube for the definitions and the numbers.
import { Value } from "typebox/value";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { coverageReply } from "../cube/fake.ts";
import { HomeMetrics } from "../metrics/result.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { memoryHomeMetrics } from "../home/metrics.ts";
import { clientRepo } from "./client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
let repoDir: string;

beforeAll(async () => {
  repoDir = await clientRepo(false);
});

beforeEach(() => {
  fake.cubeMeta.clear();
  fake.cubeMeta.set("sales", { sources: ["shopify.orders"], date: "happened_at" });
  fake.cubeMeta.set("orders", { date: "ordered_at" });
  fake.members.set("everyone", [
    { name: "sales.net_revenue", kind: "measure", aggType: "sum", shortTitle: "Net revenue" },
    { name: "sales.happened_at", kind: "dimension", type: "time" },
    { name: "orders.count", kind: "measure", shortTitle: "Orders" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
});

/** Ana, on a client whose Home names net revenue, with no database to keep a choice in. */
const context = (): Context =>
  testContext({
    person: {
      email: "ana@acme.com",
      role: "viewer",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    cube: fake.cube,
    repoDir,
    homeMetrics: ["sales.net_revenue"],
  });

/** Ana where a choice can be kept. */
const choosing = (): Context => ({ ...context(), homeChoices: memoryHomeMetrics() });

/** Nov 18, 2026 is today: the 7 completed days before it, and the 7 before those. */
const PERIOD = {
  current: { first: "2026-11-11", last: "2026-11-17" },
  previous: { first: "2026-11-04", last: "2026-11-10" },
};

/** Home's days and what was chosen for them, as home.metric.list tells them. */
async function daysOf(who: Context): Promise<Pick<HomeMetrics, "period" | "range" | "inProgress">> {
  const listed = await runCommand("home.metric.list", {}, who);
  if (!listed.ok) {
    throw new Error(listed.error.message);
  }
  const {
    metrics: _metrics,
    chosen: _chosen,
    canChoose: _canChoose,
    canRefresh: _canRefresh,
    ...rest
  } = Value.Parse(HomeMetrics, listed.result);
  return rest;
}

// Nov 18, 2026 is a Wednesday, and the client's weeks start on Monday, so its week began Nov 16.
describe("choosing Home's weeks or months", () => {
  it("covers whole weeks against the same number before, until the person goes back", async () => {
    const ana = choosing();
    await expect(daysOf(ana)).resolves.toEqual({ period: PERIOD });
    const range = { unit: "week", count: 2, current: false };
    const weeks = {
      period: {
        current: { first: "2026-11-02", last: "2026-11-15" },
        previous: { first: "2026-10-19", last: "2026-11-01" },
      },
      range,
    };
    await expect(runCommand("home.set", { range }, ana)).resolves.toMatchObject({
      ok: true,
      result: { ...weeks, metrics: [{ name: "sales.net_revenue" }], chosen: false },
    });
    await expect(daysOf(ana)).resolves.toEqual(weeks);
    await expect(runCommand("home.set", { range: null }, ana)).resolves.toMatchObject({
      ok: true,
      result: { period: PERIOD },
    });
    await expect(daysOf(ana)).resolves.toEqual({ period: PERIOD });
  });

  it("adds the current week so far, against the same part of the earlier week", async () => {
    const ana = choosing();
    const range = { unit: "week", count: 2, current: true };
    await runCommand("home.set", { range }, ana);
    await expect(daysOf(ana)).resolves.toEqual({
      // Two weeks and two days, through yesterday, against the two weeks and two days before.
      period: {
        current: { first: "2026-11-02", last: "2026-11-17" },
        previous: { first: "2026-10-12", last: "2026-10-27" },
      },
      range,
      inProgress: {
        unit: "week",
        days: { first: "2026-11-16", last: "2026-11-17" },
        compared: { first: "2026-10-26", last: "2026-10-27" },
      },
    });
  });

  it("adds the current month so far, against the same days of the earlier month", async () => {
    const ana = choosing();
    const range = { unit: "month", count: 1, current: true };
    await runCommand("home.set", { range }, ana);
    await expect(daysOf(ana)).resolves.toEqual({
      period: {
        current: { first: "2026-10-01", last: "2026-11-17" },
        previous: { first: "2026-08-01", last: "2026-09-17" },
      },
      range,
      inProgress: {
        unit: "month",
        days: { first: "2026-11-01", last: "2026-11-17" },
        compared: { first: "2026-09-01", last: "2026-09-17" },
      },
    });
  });

  it("has nothing in progress on a week's first day, which has no completed day yet", async () => {
    const monday = { ...choosing(), now: () => new Date("2026-11-16T14:00:00.000Z") };
    const range = { unit: "week", count: 2, current: true };
    await runCommand("home.set", { range }, monday);
    await expect(daysOf(monday)).resolves.toEqual({
      period: {
        current: { first: "2026-11-02", last: "2026-11-15" },
        previous: { first: "2026-10-19", last: "2026-11-01" },
      },
      range,
    });
  });

  it("keeps the weeks or months apart from the metrics, and from another person's Home", async () => {
    const ana = choosing();
    const range = { unit: "month", count: 3, current: false };
    await runCommand("home.set", { range }, ana);
    await runCommand("home.set", { metrics: ["orders.count"] }, ana);
    await runCommand("home.set", { metrics: null }, ana);
    await expect(daysOf(ana)).resolves.toMatchObject({ range });
    const li = { ...ana, person: { ...ana.person, email: "li@acme.com" } };
    await expect(daysOf(li)).resolves.toEqual({ period: PERIOD });
  });

  it.each([
    ["days", { unit: "day", count: 7, current: false }],
    ["no weeks", { unit: "week", count: 0, current: false }],
    ["more than twelve", { unit: "month", count: 13, current: false }],
    ["part of a week", { unit: "week", count: 1.5, current: false }],
    ["no word on the current one", { unit: "week", count: 4 }],
    ["a key it doesn't know", { unit: "week", count: 4, current: true, completed: true }],
  ])("refuses %s, and keeps the days as they were", async (_what, range) => {
    const ana = choosing();
    await expect(runCommand("home.set", { range }, ana)).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    await expect(daysOf(ana)).resolves.toEqual({ period: PERIOD });
  });

  it("says so where there is no database, and is refused for the external MCP", async () => {
    const range = { unit: "week", count: 4, current: true };
    const none = context();
    for (const input of [{ range }, { range: null }]) {
      await expect(runCommand("home.set", input, none)).resolves.toMatchObject({
        ok: false,
        error: { code: "not_set_up" },
      });
    }
    const mcp = { ...choosing(), surface: { name: "mcp", scope: "write" } } satisfies Context;
    await expect(runCommand("home.set", { range }, mcp)).resolves.toMatchObject({ ok: false });
  });
});

/** The metrics on someone's Home, by name, and whether they chose them. */
async function metricsOf(who: Context): Promise<{ names: string[]; chosen: boolean }> {
  const listed = await runCommand("home.metric.list", {}, who);
  if (!listed.ok) {
    throw new Error(listed.error.message);
  }
  const { metrics, chosen } = Value.Parse(HomeMetrics, listed.result);
  return { names: metrics.map(({ name }) => name), chosen };
}

describe("home.set with both choices", () => {
  const range = { unit: "month", count: 2, current: false };
  const metrics = ["orders.count"];

  it("changes the metrics and the days in one call", async () => {
    const ana = choosing();
    await expect(runCommand("home.set", { metrics, range }, ana)).resolves.toMatchObject({
      ok: true,
      result: { metrics: [{ name: "orders.count" }], chosen: true, range },
    });
    await expect(metricsOf(ana)).resolves.toEqual({ names: metrics, chosen: true });
    await expect(daysOf(ana)).resolves.toMatchObject({ range });
  });

  it("puts back the metrics with null and leaves the days alone", async () => {
    const ana = choosing();
    await runCommand("home.set", { metrics, range }, ana);
    await expect(runCommand("home.set", { metrics: null }, ana)).resolves.toMatchObject({
      ok: true,
      result: { chosen: false, range },
    });
    await expect(metricsOf(ana)).resolves.toEqual({ names: ["sales.net_revenue"], chosen: false });
    await expect(daysOf(ana)).resolves.toMatchObject({ range });
  });

  it("puts back the days with null and leaves the metrics alone", async () => {
    const ana = choosing();
    await runCommand("home.set", { metrics, range }, ana);
    await expect(runCommand("home.set", { range: null }, ana)).resolves.toMatchObject({
      ok: true,
      result: { metrics: [{ name: "orders.count" }], chosen: true },
    });
    await expect(daysOf(ana)).resolves.toEqual({ period: PERIOD });
    await expect(metricsOf(ana)).resolves.toEqual({ names: metrics, chosen: true });
  });

  it("puts back both with null", async () => {
    const ana = choosing();
    await runCommand("home.set", { metrics, range }, ana);
    await runCommand("home.set", { metrics: null, range: null }, ana);
    await expect(metricsOf(ana)).resolves.toEqual({ names: ["sales.net_revenue"], chosen: false });
    await expect(daysOf(ana)).resolves.toEqual({ period: PERIOD });
  });

  it("refuses an input that changes nothing", async () => {
    await expect(runCommand("home.set", {}, choosing())).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("changes neither when the metrics can't be on Home", async () => {
    const ana = choosing();
    const refused = { metrics: ["customers.count"], range };
    await expect(runCommand("home.set", refused, ana)).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    await expect(daysOf(ana)).resolves.toEqual({ period: PERIOD });
    await expect(metricsOf(ana)).resolves.toEqual({ names: ["sales.net_revenue"], chosen: false });
  });
});

const REVENUE = { title: "Net revenue", type: "number", format: "currency" };

const total = (value: string): Record<string, unknown> => ({
  annotation: { measures: { "sales.net_revenue": REVENUE }, dimensions: {}, timeDimensions: {} },
  data: [{ "sales.net_revenue": value }],
});

/** One day Cube has rows for. */
const daily = (day: string, value: string): Record<string, unknown> => ({
  annotation: {
    measures: { "sales.net_revenue": REVENUE },
    dimensions: {},
    timeDimensions: {
      "sales.happened_at.day": { title: "Sale date", type: "time", granularity: {} },
    },
  },
  data: [{ "sales.happened_at.day": `${day}T00:00:00.000`, "sales.net_revenue": value }],
});

describe("home.metric.run over the person's weeks", () => {
  it("reads the current week against the same part of the earlier one", async () => {
    const ana = choosing();
    await runCommand("home.set", { range: { unit: "week", count: 1, current: true } }, ana);
    fake.queries.length = 0;
    fake.replies.push(coverageReply({ "shopify.orders": "2026-11-18T13:00:00Z" }));
    const reply = (query: unknown): Record<string, unknown> => {
      const text = JSON.stringify(query);
      if (!text.includes('"granularity":"day"')) {
        return total("41200");
      }
      return text.includes("2026-11-09")
        ? daily("2026-11-09", "5000")
        : daily("2026-11-02", "4000");
    };
    fake.replies.push(reply, reply, reply, reply);
    const ran = await runCommand("home.metric.run", { metric: "sales.net_revenue" }, ana);
    expect(ran).toMatchObject({
      ok: true,
      result: {
        // Last week and this week's Monday and Tuesday, against the same nine days before.
        current: { dates: { match: "in", periods: [{ first: "2026-11-09", last: "2026-11-17" }] } },
        comparison: {
          compare: "previous_period",
          dates: { match: "in", periods: [{ first: "2026-10-26", last: "2026-11-03" }] },
        },
        note: null,
        trend: {
          current: [5000, 0, 0, 0, 0, 0, 0, 0, 0],
          previous: [0, 0, 0, 0, 0, 0, 0, 4000, 0],
        },
      },
    });
  });
});
