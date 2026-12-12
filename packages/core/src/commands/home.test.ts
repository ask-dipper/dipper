// home.metric.list, home.set's metrics, and home.metric.run, with a fake Cube for the definitions and the numbers.
import { Value } from "typebox/value";
import { beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import type { Context } from "../command.ts";
import { coverageReply } from "../cube/fake.ts";
import { HomeMetrics } from "../metrics/result.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { memoryMirror } from "../home/mirror/store.ts";
import { memoryHomeMetrics } from "../home/metrics.ts";
import { datedMetrics, homeMetricProblems } from "../home/tile.ts";
import { clientRepo } from "./client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
let repoDir: string;

it("reads only the chosen metrics' wording for Home and still checks dates, targets and listing", () => {
  const unrelated = vi.fn(() => ({ aliases: ["Elsewhere"] }));
  const meta = {
    cubes: [
      {
        name: "sales",
        meta: { date: "at" },
        dimensions: [
          { name: "sales.at", type: "time" },
          {
            name: "sales.store",
            get meta() {
              return unrelated();
            },
          },
        ],
        measures: [
          {
            name: "sales.other",
            get meta() {
              return unrelated();
            },
          },
          { name: "sales.orders", shortTitle: "Orders", meta: { better: "higher" } },
          { name: "sales.target", meta: { target_for: "sales.orders" } },
          { name: "sales.hidden", meta: { unlisted: true } },
        ],
      },
      { name: "ads", measures: [{ name: "ads.clicks" }], dimensions: [] },
    ],
  };
  const names = ["sales.orders", "sales.target", "sales.hidden", "ads.clicks"];
  expect(datedMetrics(meta, names)).toMatchObject([
    { name: "sales.orders", title: "Orders", better: "higher", date: "sales.at" },
  ]);
  expect(homeMetricProblems(meta, ["sales.target", "ads.clicks"])).toEqual([
    "home.metrics names sales.target, which is a target for sales.orders.",
    "home.metrics names ads.clicks, whose cube names no date in its meta.",
  ]);
  expect(unrelated).not.toHaveBeenCalled();
});

beforeAll(async () => {
  repoDir = await clientRepo(false);
});

beforeEach(() => {
  fake.cubeMeta.clear();
  fake.cubeMeta.set("sales", { sources: ["shopify.orders"], date: "happened_at" });
  fake.cubeMeta.set("orders", { date: "ordered_at" });
  fake.cubeMeta.set("margins", { date: "happened_at" });
  // The budget's date names a dimension that isn't a time, and customers name none.
  fake.cubeMeta.set("budget", { date: "sales_channel" });
  fake.members.set("everyone", [
    {
      name: "sales.net_revenue",
      kind: "measure",
      aggType: "sum",
      shortTitle: "Net revenue",
      description: "Net sales plus shipping, before tax.",
      meta: { icon: "circle-dollar-sign", better: "higher" },
    },
    { name: "sales.happened_at", kind: "dimension", type: "time" },
    { name: "orders.count", kind: "measure", shortTitle: "Orders" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
    { name: "customers.count", kind: "measure", shortTitle: "Customers" },
    { name: "customers.first_order_at", kind: "dimension", type: "time" },
    {
      name: "budget.revenue_target",
      kind: "measure",
      shortTitle: "Revenue target",
      meta: { target_for: "sales.net_revenue" },
    },
    { name: "budget.sales_channel", kind: "dimension", type: "string" },
  ]);
  fake.members.set("finance", [
    { name: "margins.gross_margin", kind: "measure", shortTitle: "Gross margin" },
    { name: "margins.happened_at", kind: "dimension", type: "time" },
  ]);
});

/** Someone in the groups, on a client whose Home names these metrics. */
const context = (groups: string[], homeMetrics?: string[]): Context =>
  testContext({
    person: { email: "ana@acme.com", role: "viewer", admin: false, support: false, groups },
    cube: fake.cube,
    repoDir,
    ...(homeMetrics === undefined ? {} : { homeMetrics }),
  });

/** Nov 18, 2026 is today: the 7 completed days before it, and the 7 before those. */
const PERIOD = {
  current: { first: "2026-11-11", last: "2026-11-17" },
  previous: { first: "2026-11-04", last: "2026-11-10" },
};

describe("home.metric.list", () => {
  it("lists the client's metrics for Home the person can query, in the client's order", async () => {
    const names = [
      "orders.count",
      "margins.gross_margin",
      "sales.net_revenue",
      // Left out: a metric with no date, a date that isn't a time, and one the model lacks.
      "customers.count",
      "budget.revenue_target",
      "sales.nothing",
    ];
    expect(await runCommand("home.metric.list", {}, context(["everyone"], names))).toEqual({
      ok: true,
      result: {
        metrics: [
          { name: "orders.count", icon: "chart-line", title: "Orders" },
          {
            name: "sales.net_revenue",
            icon: "circle-dollar-sign",
            title: "Net revenue",
            description: "Net sales plus shipping, before tax.",
            better: "higher",
          },
        ],
        period: PERIOD,
        chosen: false,
        canChoose: false,
        canRefresh: false,
      },
    });
    expect(fake.queries).toEqual([]);
  });

  it("lists none for a client that names none", async () => {
    expect(await runCommand("home.metric.list", {}, context(["everyone"]))).toEqual({
      ok: true,
      result: { metrics: [], period: PERIOD, chosen: false, canChoose: false, canRefresh: false },
    });
  });

  it("is offered to the in-app agent", async () => {
    const chat = { ...context(["everyone"]), surface: { name: "chat" } } satisfies Context;
    expect(await runCommand("home.metric.list", {}, chat)).toMatchObject({ ok: true });
  });
});

/** The names on someone's Home, and whether they chose them. */
async function home(who: Context): Promise<{ names: string[]; chosen: boolean }> {
  const listed = await runCommand("home.metric.list", {}, who);
  if (!listed.ok) {
    throw new Error(listed.error.message);
  }
  const { metrics, chosen } = Value.Parse(HomeMetrics, listed.result);
  return { names: metrics.map(({ name }) => name), chosen };
}

describe("choosing Home's metrics", () => {
  const DEFAULT = ["sales.net_revenue"];
  const choosing = (groups = ["everyone"]): Context => ({
    ...context(groups, DEFAULT),
    homeChoices: memoryHomeMetrics(),
  });

  it("keeps the person's own metrics, in their order, until they go back to the default", async () => {
    const ana = choosing();
    expect(await home(ana)).toEqual({ names: DEFAULT, chosen: false });
    const chosen = ["orders.count", "sales.net_revenue"];
    expect(await runCommand("home.set", { metrics: chosen }, ana)).toMatchObject({
      ok: true,
      result: { metrics: [{ name: "orders.count" }, { name: "sales.net_revenue" }], chosen: true },
    });
    expect(await home(ana)).toEqual({ names: chosen, chosen: true });
    expect(await runCommand("home.set", { metrics: null }, ana)).toMatchObject({
      ok: true,
      result: { metrics: [{ name: "sales.net_revenue" }], chosen: false, canChoose: true },
    });
    expect(await home(ana)).toEqual({ names: DEFAULT, chosen: false });
  });

  it("shows eight workspace defaults and saves eight personal metrics, but rejects a ninth", async () => {
    const available = Array.from({ length: 9 }, (_, i) => `sales.metric_${String(i + 1)}`);
    fake.members.set("everyone", [
      ...available.map((name): { name: string; kind: "measure" } => ({ name, kind: "measure" })),
      { name: "sales.happened_at", kind: "dimension", type: "time" },
    ]);
    const defaults = available.slice(0, 8);
    const ana = { ...choosing(), homeMetrics: defaults };
    expect(await home(ana)).toEqual({ names: defaults, chosen: false });

    const chosen = available.slice(1).reverse();
    expect(await runCommand("home.set", { metrics: chosen }, ana)).toMatchObject({
      ok: true,
    });
    expect(await runCommand("home.set", { metrics: available }, ana)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await home(ana)).toEqual({ names: chosen, chosen: true });
  });

  it("lets the in-app agent change them, and not Claude or ChatGPT", async () => {
    const ana = choosing();
    const chat = { ...ana, surface: { name: "chat" } } satisfies Context;
    const mcp = { ...ana, surface: { name: "mcp", scope: "write" } } satisfies Context;
    expect(await runCommand("home.set", { metrics: ["orders.count"] }, mcp)).toMatchObject({
      ok: false,
      error: { code: "unknown_command" },
    });
    expect(await runCommand("home.set", { metrics: null }, mcp)).toMatchObject({
      ok: false,
    });
    expect(await runCommand("home.set", { metrics: ["orders.count"] }, chat)).toMatchObject({
      ok: true,
      result: { chosen: true },
    });
    expect(await home(ana)).toEqual({ names: ["orders.count"], chosen: true });
    expect(await runCommand("home.set", { metrics: null }, chat)).toMatchObject({
      ok: true,
    });
    expect(await home(ana)).toEqual({ names: DEFAULT, chosen: false });
  });

  it("keeps one person's choice from another's Home", async () => {
    const ana = choosing();
    await runCommand("home.set", { metrics: ["orders.count"] }, ana);
    const li = { ...ana, person: { ...ana.person, email: "li@acme.com" } };
    expect(await home(li)).toEqual({ names: DEFAULT, chosen: false });
  });

  it.each([
    ["a metric the person's groups can't query", ["margins.gross_margin"]],
    ["a metric whose cube names no date", ["orders.count", "customers.count"]],
    ["a target", ["budget.revenue_target"]],
    ["no metrics", []],
    ["one twice", ["orders.count", "orders.count"]],
  ])("refuses %s, and keeps the choice as it was", async (_what, metrics) => {
    const ana = choosing();
    expect(await runCommand("home.set", { metrics }, ana)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await home(ana)).toEqual({ names: DEFAULT, chosen: false });
  });

  it("leaves out a chosen metric the person can no longer query, and keeps the choice", async () => {
    const finance = choosing(["everyone", "finance"]);
    const chosen = ["margins.gross_margin", "orders.count"];
    await runCommand("home.set", { metrics: chosen }, finance);
    const moved = { ...finance, person: { ...finance.person, groups: ["everyone"] } };
    expect(await home(moved)).toEqual({ names: ["orders.count"], chosen: true });
    expect(await home(finance)).toEqual({ names: chosen, chosen: true });
  });

  it("says so where there is no database to keep a choice in", async () => {
    const none = context(["everyone"], DEFAULT);
    for (const input of [{ metrics: ["orders.count"] }, { metrics: null }]) {
      expect(await runCommand("home.set", input, none)).toMatchObject({
        ok: false,
        error: { code: "not_set_up" },
      });
    }
  });

  it("is refused for the external MCP, which only reads Home", async () => {
    const mcp = { ...choosing(), surface: { name: "mcp", scope: "write" } } satisfies Context;
    expect(await runCommand("home.set", { metrics: ["orders.count"] }, mcp)).toMatchObject({
      ok: false,
    });
    expect(await runCommand("home.metric.list", {}, mcp)).toMatchObject({ ok: true });
  });
});

const REVENUE = { title: "Net revenue", type: "number", format: "currency" };

const total = (value: string): Record<string, unknown> => ({
  annotation: { measures: { "sales.net_revenue": REVENUE }, dimensions: {}, timeDimensions: {} },
  data: [{ "sales.net_revenue": value }],
});

/** The days Cube has rows for. It leaves out a day with no sales. */
const daily = (days: Record<string, string>): Record<string, unknown> => ({
  annotation: {
    measures: { "sales.net_revenue": REVENUE },
    dimensions: {},
    timeDimensions: {
      "sales.happened_at.day": { title: "Sale date", type: "time", granularity: {} },
    },
  },
  data: Object.entries(days).map(([day, value]) => ({
    "sales.happened_at.day": `${day}T00:00:00.000`,
    "sales.net_revenue": value,
  })),
});

/** Cube's reply to any of a tile's four loads, which run at once: each period's total and days. */
function answered(query: unknown): Record<string, unknown> {
  const text = JSON.stringify(query);
  const current = text.includes("2026-11-11");
  if (text.includes('"granularity":"day"')) {
    return current
      ? daily({ "2026-11-11": "5000", "2026-11-14": "7000" })
      : daily({ "2026-11-04": "4000" });
  }
  return total(current ? "41200" : "38000");
}

describe("home.metric.run", () => {
  it("reads the metric over the last 7 completed days and the 7 before, by its cube's date", async () => {
    fake.replies.push(coverageReply({ "shopify.orders": "2026-11-18T13:00:00Z" }));
    fake.replies.push(answered, answered, answered, answered);
    const ran = await runCommand(
      "home.metric.run",
      { metric: "sales.net_revenue" },
      context(["everyone"]),
    );
    expect(ran).toMatchObject({
      ok: true,
      asOf: "2026-11-18T13:00:00Z",
      result: {
        current: {
          dates: { match: "in", periods: [PERIOD.current] },
          rows: [{ "sales.net_revenue": 41_200 }],
        },
        comparison: {
          compare: "previous_period",
          dates: { match: "in", periods: [PERIOD.previous] },
          rows: [{ "sales.net_revenue": 38_000 }],
        },
        note: null,
        // A value for each of the 7 days, in order, with 0 for a day with no sales.
        trend: {
          current: [5000, 0, 0, 7000, 0, 0, 0],
          previous: [4000, 0, 0, 0, 0, 0, 0],
        },
      },
    });
    const loads = fake.queries.slice(1);
    expect(loads).toHaveLength(4);
    for (const load of loads) {
      expect(load).toMatchObject({
        measures: ["sales.net_revenue"],
        timeDimensions: [{ dimension: "sales.happened_at" }],
        timezone: "America/New_York",
      });
    }
    expect(
      loads.filter((load) => JSON.stringify(load).includes('"granularity":"day"')),
    ).toHaveLength(2);
  });

  it("refuses a metric the person's groups can't query", async () => {
    expect(
      await runCommand(
        "home.metric.run",
        { metric: "margins.gross_margin" },
        context(["everyone"]),
      ),
    ).toMatchObject({ ok: false, error: { code: "restricted" } });
  });

  it.each(["customers.count", "budget.revenue_target", "sales.nothing"])(
    "refuses %s, which can't be on Home",
    async (metric) => {
      expect(await runCommand("home.metric.run", { metric }, context(["everyone"]))).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
      expect(fake.queries).toEqual([]);
    },
  );
});

describe("home.metric.run with the Home mirror", () => {
  const run = async (ctx: Context, metric = "sales.net_revenue") =>
    runCommand("home.metric.run", { metric }, ctx);

  /** Queues Cube's replies for one tile read from it. */
  const queueTile = (): void => {
    fake.replies.push(coverageReply({ "shopify.orders": "2026-11-18T13:00:00Z" }));
    fake.replies.push(answered, answered, answered, answered);
  };

  it("reads a tile from Cube once, and from the mirror after, for anyone who can query it", async () => {
    const homeMirror = memoryMirror();
    queueTile();
    const first = await run({ ...context(["everyone"]), homeMirror });
    expect(fake.queries).toHaveLength(5);
    const again = await run({ ...context(["everyone", "finance"]), homeMirror });
    expect(again).toEqual(first);
    expect(again).toMatchObject({ ok: true, asOf: "2026-11-18T13:00:00Z" });
    expect(fake.queries).toHaveLength(5);
  });

  it("asks Cube, which refuses, for a mirrored metric the person's groups can't query", async () => {
    const homeMirror = memoryMirror();
    fake.cubeMeta.set("margins", { sources: ["shopify.orders"], date: "happened_at" });
    queueTile();
    await run({ ...context(["everyone", "finance"]), homeMirror }, "margins.gross_margin");
    expect(
      await run({ ...context(["everyone"]), homeMirror }, "margins.gross_margin"),
    ).toMatchObject({ ok: false, error: { code: "restricted" } });
  });

  it("reads Cube again the next day, and for other days covered", async () => {
    const homeMirror = memoryMirror();
    const homeChoices = memoryHomeMetrics();
    queueTile();
    await run({ ...context(["everyone"]), homeMirror, homeChoices });
    queueTile();
    await run({
      ...context(["everyone"]),
      homeMirror,
      now: () => new Date("2026-11-19T14:00:00.000Z"),
    });
    expect(fake.queries).toHaveLength(10);
    await homeChoices.setRange("ana@acme.com", { unit: "week", count: 2, current: false }, "");
    queueTile();
    await run({ ...context(["everyone"]), homeMirror, homeChoices });
    expect(fake.queries).toHaveLength(15);
  });

  it("reads Cube again when the metric's cube names another date", async () => {
    const homeMirror = memoryMirror();
    queueTile();
    await run({ ...context(["everyone"]), homeMirror });
    fake.members
      .get("everyone")
      ?.push({ name: "sales.shipped_at", kind: "dimension", type: "time" });
    fake.cubeMeta.set("sales", { sources: ["shopify.orders"], date: "shipped_at" });
    queueTile();
    await run({ ...context(["everyone"]), homeMirror });
    expect(fake.queries).toHaveLength(10);
  });
});
