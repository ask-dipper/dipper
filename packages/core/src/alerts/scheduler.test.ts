// One pass of the scheduler, over alerts in memory and a fake Cube on this machine.
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Person } from "../access/access.ts";
import { coverageReply, startFakeCube, type FakeCube } from "../cube/fake.ts";
import { testContext } from "../test/context.ts";
import { DEFAULT_FAILURES } from "./decide.ts";
import { runDueAlerts, type AlertMessage, type SchedulerParts } from "./scheduler.ts";
import { memoryAlerts, type AlertStore, type StoredAlert } from "./store.ts";

let cube: FakeCube;
let store: AlertStore;
let sent: AlertMessage[];
let reported: unknown[];
let listed: Set<string>;
let groups: string[];
let quiet: { start: string; end: string } | undefined;
let now: Date;

const SAM = "sam@acme.com";

beforeEach(async () => {
  cube = await startFakeCube();
  cube.members.set("everyone", [
    { name: "orders.order_value", kind: "measure", type: "number", aggType: "sum" },
  ]);
  cube.members.set("finance", [{ name: "margins.cogs", kind: "measure", type: "number" }]);
  store = memoryAlerts();
  sent = [];
  reported = [];
  listed = new Set([SAM]);
  groups = ["everyone"];
  quiet = undefined;
  // Wednesday, Nov 18, 2026, 9:00 AM in New York.
  now = new Date("2026-11-18T14:00:00.000Z");
});
afterEach(() => {
  cube.close();
});

function scheduler(more: Partial<SchedulerParts> = {}): SchedulerParts {
  return {
    store,
    settings: async () =>
      Promise.resolve({ timezone: "America/New_York", quiet, failures: DEFAULT_FAILURES }),
    contextOf: async (owner) => {
      const person: Person = { email: owner, role: "viewer", groups, admin: false, support: false };
      const context = testContext({ person, cube: cube.cube, repoDir: resolve("fixtures/client") });
      return Promise.resolve(listed.has(owner) ? { ...context, now: () => now } : undefined);
    },
    deliver: async (message) => {
      sent.push(message);
      return Promise.resolve();
    },
    now: () => now,
    report: (error) => reported.push(error),
    ...more,
  };
}

/** Cube's reply with one order value. */
function value(amount: number) {
  return {
    annotation: {
      measures: { "orders.order_value": { type: "number", title: "Order value" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.order_value": String(amount) }],
  };
}

/** Sam's alert, daily at 9:00 AM, made the evening before. */
async function alert(more: Partial<StoredAlert> = {}): Promise<StoredAlert> {
  const made: StoredAlert = {
    id: "a",
    owner: SAM,
    name: "Order value above 50k",
    note: null,
    query: { measures: ["orders.order_value"] },
    sql: "SELECT orders_order_value AS value, orders_order_value > 50000 AS triggered FROM result",
    schedule: "0 9 * * *",
    channel: "email",
    options: {},
    app: null,
    state: "active",
    pausedReason: null,
    createdAt: "2026-11-18T01:00:00.000Z",
    updatedAt: "2026-11-18T01:00:00.000Z",
    ...more,
  };
  await store.create(made);
  return made;
}

const outcomes = async () => (await store.runs("a", 50)).map(({ outcome }) => outcome);

/** Moves the clock, then makes a pass. */
async function passAt(at: string): Promise<number> {
  now = new Date(at);
  return runDueAlerts(scheduler());
}

/** A scheduler whose alerts the owner changes as the pass's first check starts. */
function interrupted(act: () => Promise<void>): SchedulerParts {
  const parts = scheduler();
  let acted = false;
  return {
    ...parts,
    contextOf: async (owner) => {
      if (!acted) {
        acted = true;
        await act();
      }
      return parts.contextOf(owner);
    },
  };
}

/** When the owner changes an alert mid-pass. */
const EDITED = "2026-11-18T13:59:30.000Z";

describe("runDueAlerts", () => {
  it("runs a due alert as its owner, records the run, and sends on the turn to true", async () => {
    await alert();
    cube.replies.push(value(60_000));
    expect(await runDueAlerts(scheduler())).toBe(1);
    expect(await store.runs("a", 10)).toEqual([
      {
        at: "2026-11-18T14:00:00.000Z",
        outcome: "true",
        row: { value: 60_000, triggered: true },
        asOf: null,
        error: null,
        sent: true,
      },
    ]);
    expect(sent).toMatchObject([
      { kind: "triggered", alert: { id: "a" }, check: { triggered: true, row: { value: 60_000 } } },
    ]);
    // It ran for this time, so the next pass leaves it alone.
    expect(await passAt("2026-11-18T14:01:00.000Z")).toBe(0);
    expect(cube.queries).toHaveLength(1);
  });

  it("leaves alone an alert that isn't due, is paused, or is expired", async () => {
    await alert({ schedule: "0 10 * * *" });
    await alert({ id: "b", state: "paused" });
    await alert({ id: "c", state: "expired" });
    expect(await runDueAlerts(scheduler())).toBe(0);
    expect(cube.queries).toEqual([]);
  });

  it("sends once while true, then again after a turn to false", async () => {
    await alert();
    cube.replies.push(value(60_000), value(70_000), value(10), value(80_000));
    await passAt("2026-11-18T14:00:00.000Z");
    await passAt("2026-11-19T14:00:00.000Z");
    await passAt("2026-11-20T14:00:00.000Z");
    await passAt("2026-11-21T14:00:00.000Z");
    expect(await outcomes()).toEqual(["true", "false", "true", "true"]);
    expect(sent.map(({ kind }) => kind)).toEqual(["triggered", "triggered"]);
  });

  it("expires an alert that sends once", async () => {
    await alert({ options: { expireAfterSending: true } });
    cube.replies.push(value(60_000));
    await runDueAlerts(scheduler());
    expect(await store.get("a")).toMatchObject({ state: "expired" });
    expect(sent).toMatchObject([{ kind: "triggered", alert: { state: "expired" } }]);
    expect(await passAt("2026-11-19T14:00:00.000Z")).toBe(0);
  });

  it("runs nothing in the quiet period, then each held alert once when it ends", async () => {
    quiet = { start: "22:00", end: "06:00" };
    await alert({ schedule: "0 * * * *", updatedAt: "2026-11-18T02:30:00.000Z" });
    // 11:00 PM and 5:59 AM in New York.
    expect(await passAt("2026-11-18T04:00:00.000Z")).toBe(0);
    expect(await passAt("2026-11-18T10:59:00.000Z")).toBe(0);
    expect(cube.queries).toEqual([]);
    cube.replies.push(value(1), value(2));
    expect(await passAt("2026-11-18T11:00:00.000Z")).toBe(1);
    expect(await passAt("2026-11-18T11:30:00.000Z")).toBe(0);
    expect(await passAt("2026-11-18T12:00:00.000Z")).toBe(1);
    expect(await outcomes()).toEqual(["false", "false"]);
  });

  it("skips a run when the data is no newer than at the last run", async () => {
    cube.cubeMeta.set("orders", { sources: ["shopify.orders"] });
    cube.members.set("dipper", [
      { name: "coverage.source", kind: "dimension", type: "string" },
      { name: "coverage.complete_until", kind: "dimension", type: "string" },
    ]);
    const monday = coverageReply({ "shopify.orders": "2026-11-18T05:00:00.000Z" });
    const tuesday = coverageReply({ "shopify.orders": "2026-11-19T05:00:00.000Z" });
    await alert();
    // Each run reads coverage once, before its data.
    cube.replies.push(monday, value(10));
    await passAt("2026-11-18T14:00:00.000Z");
    cube.replies.push(monday);
    await passAt("2026-11-19T14:00:00.000Z");
    cube.replies.push(tuesday, value(60_000));
    await passAt("2026-11-20T14:00:00.000Z");
    expect(await store.runs("a", 10)).toMatchObject([
      { outcome: "true", asOf: "2026-11-19T05:00:00.000Z", sent: true },
      { outcome: "skipped", row: null, error: "No new data since the last run.", sent: false },
      { outcome: "false", asOf: "2026-11-18T05:00:00.000Z" },
    ]);
    expect(cube.queries).toHaveLength(5);
  });

  it("records a failed run, tells the owner at the second in a row, and recovers", async () => {
    await alert();
    cube.replies.push({ error: "Boom" }, { error: "Boom" }, value(60_000));
    await passAt("2026-11-18T14:00:00.000Z");
    expect(sent).toEqual([]);
    await passAt("2026-11-19T14:00:00.000Z");
    expect(sent).toMatchObject([
      { kind: "failing", alert: { id: "a" }, reason: "Cube sent a reply Dipper can't read." },
    ]);
    await passAt("2026-11-20T14:00:00.000Z");
    expect(await outcomes()).toEqual(["true", "failed", "failed"]);
    expect(sent.map(({ kind }) => kind)).toEqual(["failing", "triggered"]);
    expect(await store.get("a")).toMatchObject({ state: "active" });
  });

  it("pauses an alert whose owner left access.yaml, and tells nobody", async () => {
    await alert();
    listed.clear();
    await runDueAlerts(scheduler());
    expect(await store.get("a")).toMatchObject({
      state: "paused",
      pausedReason: "Its owner is no longer listed in access.yaml.",
    });
    expect(sent).toEqual([]);
    expect(await outcomes()).toEqual([]);
  });

  it("pauses at once an alert whose owner can no longer see what it reads", async () => {
    await alert({ query: { measures: ["margins.cogs"] } });
    await runDueAlerts(scheduler());
    const paused = await store.get("a");
    expect(paused?.state).toBe("paused");
    expect(paused?.pausedReason).toMatch(/^Its owner can no longer see what it reads\./);
    expect(sent).toMatchObject([{ kind: "paused", alert: { state: "paused" } }]);
    expect(cube.queries).toEqual([]);
  });

  it("pauses an alert whose schedule it can't read", async () => {
    await alert({ schedule: "*/5 * * * *" });
    expect(await runDueAlerts(scheduler())).toBe(0);
    expect(await store.get("a")).toMatchObject({ state: "paused" });
    expect(sent).toMatchObject([{ kind: "paused" }]);
  });

  it("keeps running when a message can't be sent, and sends it on the next true run", async () => {
    await alert({ options: { expireAfterSending: true } });
    await alert({ id: "b" });
    cube.replies.push(value(60_000), value(60_000), value(70_000), value(70_000));
    const failing = scheduler({
      deliver: async () => Promise.reject(new Error("Postmark is down")),
    });
    expect(await runDueAlerts(failing)).toBe(2);
    expect(reported).toHaveLength(2);
    expect(await store.runs("b", 10)).toMatchObject([{ outcome: "true", sent: false }]);
    // Nothing went out, so the alert that expires after sending is still active.
    expect(await store.get("a")).toMatchObject({ state: "active" });
    await passAt("2026-11-19T14:00:00.000Z");
    expect(sent.map(({ kind, alert: { id } }) => [kind, id])).toEqual([
      ["triggered", "a"],
      ["triggered", "b"],
    ]);
    expect(await store.get("a")).toMatchObject({ state: "expired" });
  });

  it("records that nothing went out where there is no channel", async () => {
    await alert();
    cube.replies.push(value(60_000));
    const { deliver: _deliver, ...silent } = scheduler();
    await runDueAlerts(silent);
    expect(await store.runs("a", 10)).toMatchObject([{ outcome: "true", sent: false }]);
  });

  it("keeps personal check values in the owner's history and out of the channel", async () => {
    cube.members.set("everyone", [
      { name: "orders.order_value", kind: "measure", type: "number", aggType: "sum" },
      { name: "orders.email", kind: "dimension", type: "string", meta: { pii: true } },
    ]);
    groups = ["everyone", "pii"];
    await alert();
    const query = { measures: ["orders.order_value"], dimensions: ["orders.email"] };
    await alert({ id: "b", query });
    cube.replies.push(value(60_000), value(72_345));
    await runDueAlerts(scheduler());
    expect(sent).toMatchObject([
      { alert: { id: "a" }, check: { row: { value: 60_000 } } },
      { alert: { id: "b" }, kind: "triggered", check: "withheld" },
    ]);
    expect(JSON.stringify(sent)).not.toContain("72345");
    expect(sent[1]?.alert).not.toHaveProperty("query");
    expect(sent[1]?.alert).not.toHaveProperty("sql");
    expect(await store.runs("b", 1)).toMatchObject([{ row: { value: 72_345 }, sent: true }]);
  });

  it("leaves alone an alert its owner pauses while the pass checks an earlier one", async () => {
    await alert();
    const b = await alert({ id: "b" });
    cube.replies.push(value(60_000));
    const pass = interrupted(async () =>
      store.update({ ...b, state: "paused", updatedAt: EDITED }),
    );
    expect(await runDueAlerts(pass)).toBe(1);
    expect(await store.get("b")).toMatchObject({ state: "paused", updatedAt: EDITED });
    expect(cube.queries).toHaveLength(1);
    expect(sent.map(({ alert: { id } }) => id)).toEqual(["a"]);
    expect(await store.runs("b", 10)).toEqual([]);
  });

  it("leaves alone an alert its owner edits while the pass checks an earlier one", async () => {
    await alert();
    const b = await alert({ id: "b" });
    cube.replies.push(value(60_000));
    const edited = {
      ...b,
      sql: "SELECT orders_order_value > 1 AS triggered FROM result",
      schedule: "0 10 * * *",
      updatedAt: EDITED,
    };
    expect(await runDueAlerts(interrupted(async () => store.update(edited)))).toBe(1);
    expect(await store.get("b")).toEqual({ ...edited, lastRun: null });
    expect(cube.queries).toHaveLength(1);
  });

  it("keeps an edit made during the alert's own check when the run changes its state", async () => {
    const a = await alert({ options: { expireAfterSending: true } });
    cube.replies.push(value(60_000));
    const sql = "SELECT orders_order_value > 1 AS triggered FROM result";
    const pass = interrupted(async () => store.update({ ...a, sql, updatedAt: EDITED }));
    await runDueAlerts(pass);
    expect(sent).toMatchObject([{ kind: "triggered" }]);
    expect(await store.get("a")).toMatchObject({ state: "active", sql, updatedAt: EDITED });
  });

  it("doesn't pause an alert whose schedule its owner fixes mid-pass", async () => {
    await alert();
    const b = await alert({ id: "b", schedule: "*/5 * * * *" });
    cube.replies.push(value(10));
    const fixed = { ...b, schedule: "0 10 * * *", updatedAt: EDITED };
    await runDueAlerts(interrupted(async () => store.update(fixed)));
    expect(await store.get("b")).toEqual({ ...fixed, lastRun: null });
    expect(sent).toEqual([]);
  });

  it("forgets runs older than 90 days", async () => {
    await alert({ state: "paused" });
    const old = { outcome: "false", row: null, asOf: null, error: null, sent: false } as const;
    await store.addRun("a", { at: "2026-08-19T13:00:00.000Z", ...old });
    await store.addRun("a", { at: "2026-08-21T13:00:00.000Z", ...old });
    await runDueAlerts(scheduler());
    expect((await store.runs("a", 10)).map(({ at }) => at)).toEqual(["2026-08-21T13:00:00.000Z"]);
  });
});
