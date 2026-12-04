// The alert commands, over alerts in memory and a fake Cube on this machine.
import { resolve } from "node:path";
import { Value } from "typebox/value";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Person } from "../access/access.ts";
import { Alert, MAX_ACTIVE } from "../alerts/schema.ts";
import { memoryAlerts, type AlertStore } from "../alerts/store.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";

let cube: FakeCube;
let alerts: AlertStore;

const person = (email: string, admin = false): Person => ({
  email,
  role: "viewer",
  groups: ["everyone"],
  admin,
  support: false,
});

const as = (who: Person): Context =>
  testContext({ person: who, cube: cube.cube, repoDir: resolve("fixtures/client"), alerts });

const SAM = person("Sam@acme.com");
const LI = person("li@acme.com");
const MAYA = person("maya@acme.com", true);

beforeEach(async () => {
  cube = await startFakeCube();
  cube.members.set("everyone", [
    { name: "orders.order_value", kind: "measure", type: "number", aggType: "sum" },
    { name: "orders.sales_channel", kind: "dimension", type: "string" },
  ]);
  cube.members.set("finance", [{ name: "margins.cogs", kind: "measure", type: "number" }]);
  alerts = memoryAlerts();
});
afterEach(() => {
  cube.close();
});

/** Cube's reply: one row a channel, with its order value. */
function reply(values: Record<string, number>) {
  return {
    annotation: {
      measures: { "orders.order_value": { type: "number", title: "Orders Order value" } },
      dimensions: { "orders.sales_channel": { type: "string", title: "Orders Sales channel" } },
      timeDimensions: {},
    },
    data: Object.entries(values).map(([channel, value]) => ({
      "orders.sales_channel": channel,
      "orders.order_value": String(value),
    })),
  };
}

const ABOVE_50K =
  "SELECT sum(orders_order_value) AS value, 50000 AS threshold, sum(orders_order_value) > 50000 AS triggered FROM result";

const settings = {
  name: " Order value above 50k ",
  query: { measures: ["orders.order_value"], dimensions: ["orders.sales_channel"] },
  sql: ABOVE_50K,
  schedule: "0 9 * * 1-5",
};

/** The result of a command that worked, or a failed test. */
async function done(name: string, input: unknown, context: Context): Promise<unknown> {
  const envelope = await runCommand(name, input, context);
  if (!envelope.ok) {
    throw new Error(`${name} failed: ${envelope.error.message}`);
  }
  return envelope.result;
}

/** Makes Sam's alert, and returns its id. */
async function made(context = as(SAM), input: unknown = settings): Promise<string> {
  cube.replies.push(reply({ web: 40_000, pos: 20_000 }));
  const alert = Value.Parse(Alert, await done("alert.create", input, context));
  expect(alert).toMatchObject({ ...(await alerts.get(alert.id)) });
  return alert.id;
}

describe("alert.create", () => {
  it("makes an active alert for the person, after running its check once", async () => {
    const id = await made();
    expect(await alerts.get(id)).toEqual({
      id,
      owner: "sam@acme.com",
      name: "Order value above 50k",
      note: null,
      query: settings.query,
      sql: ABOVE_50K,
      schedule: "0 9 * * 1-5",
      channel: "email",
      options: {},
      app: null,
      state: "active",
      pausedReason: null,
      createdAt: "2026-11-18T14:00:00.000Z",
      updatedAt: "2026-11-18T14:00:00.000Z",
      lastRun: null,
    });
    expect(cube.queries).toHaveLength(1);
  });

  it.each([
    [
      "no triggered column",
      "SELECT sum(orders_order_value) AS value FROM result",
      /named triggered/,
    ],
    ["several rows", "SELECT orders_order_value > 1 AS triggered FROM result", /it returned 2/],
    ["no rows", "SELECT true AS triggered FROM result WHERE false", /it returned 0/],
    ["a null triggered", "SELECT NULL::BOOLEAN AS triggered", /it is null/],
    ["a triggered that isn't a boolean", "SELECT 1 AS triggered", /it is a number/],
    ["SQL that fails", "SELECT nope FROM result", /nope/],
  ])("refuses a check with %s, and makes nothing", async (_, sql, message) => {
    cube.replies.push(reply({ web: 40_000, pos: 20_000 }));
    const result = await runCommand("alert.create", { ...settings, sql }, as(SAM));
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(result.ok ? "" : result.error.message).toMatch(message);
    expect(await alerts.list()).toEqual([]);
  });

  it("refuses a check over a member the person's groups can't see", async () => {
    const query = { measures: ["margins.cogs"] };
    const result = await runCommand("alert.create", { ...settings, query }, as(SAM));
    expect(result).toMatchObject({ ok: false, error: { code: "restricted" } });
    expect(await alerts.list()).toEqual([]);
  });

  it.each([
    ["every minute", "* * * * *"],
    ["every 15 minutes", "*/15 * * * *"],
    ["twice an hour", "0,30 9 * * *"],
    ["four fields", "0 9 * *"],
  ])("refuses a schedule of %s", async (_, schedule) => {
    const result = await runCommand("alert.create", { ...settings, schedule }, as(SAM));
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(cube.queries).toEqual([]);
  });

  it("refuses one more than the most active alerts, and counts no paused one", async () => {
    const first = await made();
    for (let count = 1; count < MAX_ACTIVE; count += 1) {
      await made();
    }
    const full = await runCommand("alert.create", settings, as(SAM));
    expect(full).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(full.ok ? "" : full.error.message).toMatch(/25 active alerts/);
    // Another person's alerts don't count, and a paused one makes room.
    await made(as(LI));
    await done("alert.pause", { id: first }, as(SAM));
    await made();
    const resumed = await runCommand("alert.resume", { id: first }, as(SAM));
    expect(resumed).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("says so where there is no database to keep alerts in", async () => {
    const context = testContext({
      person: SAM,
      cube: cube.cube,
      repoDir: resolve("fixtures/client"),
    });
    const result = await runCommand("alert.list", {}, context);
    expect(result).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });
});

describe("an alert as the commands return it", () => {
  it("has its schedule in words and its next run, in the client's time zone", async () => {
    const id = await made();
    // Wednesday at 9:00 AM in New York, so the next weekday at 9:00 AM is Thursday.
    await expect(done("alert.get", { id }, as(SAM))).resolves.toMatchObject({
      scheduleInWords: "Weekdays at 9:00 AM",
      nextRunAt: "2026-11-19T14:00:00.000Z",
    });
    await expect(done("alert.pause", { id }, as(SAM))).resolves.toMatchObject({
      nextRunAt: null,
    });
  });

  it("says when the quiet period moves the next run", async () => {
    const id = await made(as(SAM), { ...settings, schedule: "0 5 * * *" });
    const quiet = { alertSettings: { quiet: { start: "22:00", end: "06:00" } } };
    await expect(done("alert.get", { id }, { ...as(SAM), ...quiet })).resolves.toMatchObject({
      scheduleInWords: "Daily at 5:00 AM",
      nextRunAt: "2026-11-19T11:00:00.000Z",
    });
  });
});

describe("alert.from_dataset", () => {
  it("works out the query an alert on an app's dataset starts from, with its measures' titles", async () => {
    cube.members.set("everyone", [
      { name: "sales.net_revenue", kind: "measure", type: "number", title: "Net revenue" },
      { name: "sales.sales_channel", kind: "dimension", type: "string" },
      { name: "sales.happened_at", kind: "dimension", type: "time" },
    ]);
    const input = { app: "weekly-sales", dataset: "totals", inputs: { channel: "web" } };
    await expect(done("alert.from_dataset", input, as(SAM))).resolves.toEqual({
      query: {
        measures: ["sales.net_revenue"],
        filters: [{ member: "sales.sales_channel", operator: "equals", values: ["web"] }],
        dates: {
          dimension: "sales.happened_at",
          range: { operator: "in_last", count: 8, unit: "week", completed: true },
        },
      },
      measures: [{ name: "sales.net_revenue", title: "Net revenue" }],
    });
  });

  it("answers for an app the person can't see as for one that doesn't exist", async () => {
    const input = { app: "margins", dataset: "totals" };
    const result = await runCommand("alert.from_dataset", input, as(SAM));
    expect(result).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});

describe("an alert's owner", () => {
  it("changes only the settings given, and runs a changed check first", async () => {
    const id = await made();
    const renamed = await done("alert.update", { id, name: "Renamed", note: "Look" }, as(SAM));
    expect(renamed).toMatchObject({ name: "Renamed", note: "Look", sql: ABOVE_50K });
    expect(cube.queries).toHaveLength(1);
    cube.replies.push(reply({ web: 1 }));
    const broken = await runCommand("alert.update", { id, sql: "SELECT 1 AS n" }, as(SAM));
    expect(broken).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await alerts.get(id)).toMatchObject({ name: "Renamed", sql: ABOVE_50K });
    cube.replies.push(reply({ web: 1 }));
    const options = { expireAfterSending: true };
    const sql = "SELECT true AS triggered";
    await expect(done("alert.update", { id, sql, options }, as(SAM))).resolves.toMatchObject({
      sql,
      options,
      name: "Renamed",
    });
  });

  it("works out a query's dates again at each run", async () => {
    const range = { operator: "in_last", count: 7, unit: "day", completed: true };
    const query = { ...settings.query, dates: { dimension: "orders.ordered_at", range } };
    cube.members
      .get("everyone")
      ?.push({ name: "orders.ordered_at", kind: "dimension", type: "time" });
    const id = await made(as(SAM), { ...settings, query });
    expect(await alerts.get(id)).toMatchObject({ query });
    // Made on Nov 18, the check read Nov 11 to 17.
    expect(cube.queries.at(-1)).toMatchObject({
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-11-11", "2026-11-17"] }],
    });
    cube.replies.push(reply({ web: 1 }));
    const later = { ...as(SAM), now: () => new Date("2026-11-20T14:00:00.000Z") };
    await done("alert.preview", { id }, later);
    expect(cube.queries.at(-1)).toMatchObject({
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-11-13", "2026-11-19"] }],
    });
  });

  it("previews its check on current data, and a check not yet made", async () => {
    const id = await made();
    cube.replies.push(reply({ web: 40_000, pos: 20_000 }), reply({ web: 10 }));
    await expect(done("alert.preview", { id }, as(SAM))).resolves.toMatchObject({
      triggered: true,
      row: { value: 60_000, threshold: 50_000, triggered: true },
    });
    const { query, sql } = settings;
    await expect(done("alert.preview", { query, sql }, as(SAM))).resolves.toMatchObject({
      triggered: false,
      row: { value: 10 },
    });
    // A preview saves no run.
    expect(await alerts.runs(id, 10)).toEqual([]);
    const both = await runCommand("alert.preview", { id, sql }, as(SAM));
    expect(both).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("pauses, resumes, lists, reads its runs, and removes", async () => {
    const id = await made();
    await expect(done("alert.pause", { id }, as(SAM))).resolves.toMatchObject({ state: "paused" });
    await expect(done("alert.resume", { id }, as(SAM))).resolves.toMatchObject({ state: "active" });
    const run = {
      at: "2026-11-18T15:00:00.000Z",
      row: { triggered: true },
      asOf: null,
      error: null,
      sent: true,
    };
    await alerts.addRun(id, { ...run, outcome: "true" });
    await expect(done("alert.runs", { id }, as(SAM))).resolves.toEqual([
      { ...run, outcome: "true" },
    ]);
    await expect(done("alert.list", {}, as(SAM))).resolves.toMatchObject([
      { id, lastRun: { at: run.at, outcome: "true" } },
    ]);
    await expect(done("alert.remove", { id }, as(SAM))).resolves.toEqual({ id });
    expect(await alerts.list()).toEqual([]);
  });
});

describe("someone else's alert", () => {
  it("doesn't exist for another person, on any command", async () => {
    const id = await made();
    await expect(done("alert.list", {}, as(LI))).resolves.toEqual([]);
    for (const name of ["get", "update", "pause", "resume", "remove", "preview", "runs"]) {
      const result = await runCommand(`alert.${name}`, { id }, as(LI));
      expect({ name, ...result }).toMatchObject({ ok: false, error: { code: "not_found" } });
    }
    const everyone = await runCommand("alert.list", { everyone: true }, as(LI));
    expect(everyone).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await alerts.get(id)).toMatchObject({ state: "active" });
  });

  it("can be seen, paused, and removed by an admin, who can't change it or read its results", async () => {
    const id = await made();
    await expect(done("alert.list", { everyone: true }, as(MAYA))).resolves.toMatchObject([{ id }]);
    await expect(done("alert.get", { id }, as(MAYA))).resolves.toMatchObject({ id });
    for (const name of ["update", "resume", "preview", "runs"]) {
      const result = await runCommand(`alert.${name}`, { id }, as(MAYA));
      expect({ name, ...result }).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
    expect(cube.queries).toHaveLength(1);
    await expect(done("alert.pause", { id }, as(MAYA))).resolves.toMatchObject({ state: "paused" });
    await expect(done("alert.remove", { id }, as(MAYA))).resolves.toEqual({ id });
  });
});
