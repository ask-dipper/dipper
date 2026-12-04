// One scenario for the alert stores, which memory answers in a unit test and Postgres in a stack
// test, so the two can't drift apart.
import type { AlertStore, StoredAlert } from "./store.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const B_MADE = "2026-11-18T12:00:01.000Z";
const EXPIRED_AT = "2026-11-19T16:00:00.000Z";

function alert(id: string, owner: string, createdAt: string): StoredAlert {
  return {
    id,
    owner,
    name: `Alert ${id}`,
    note: null,
    query: { measures: ["orders.net_revenue"] },
    sql: "SELECT orders_net_revenue > 50000 AS triggered FROM result",
    schedule: "0 9 * * *",
    channel: "email",
    options: { repeatEveryHours: 72 },
    app: null,
    state: "active",
    pausedReason: null,
    createdAt,
    updatedAt: createdAt,
  };
}

/** Creates, changes, runs, and removes alerts, and reads it all back. */
export async function playAlerts(store: AlertStore): Promise<unknown> {
  await store.create(alert("b", SAM, B_MADE));
  await store.create(alert("a", SAM, "2026-11-18T12:00:00.000Z"));
  await store.create(alert("c", MAYA, "2026-11-18T12:00:02.000Z"));
  const run = {
    row: { triggered: false, value: 41_000 },
    asOf: "2026-11-18T05:00:00.000Z",
    error: null,
    sent: false,
  };
  await store.addRun("a", { at: "2026-11-18T14:00:00.000Z", outcome: "false", ...run });
  await store.addRun("a", {
    at: "2026-11-19T14:00:00.000Z",
    outcome: "failed",
    row: null,
    asOf: null,
    error: "Cube failed (500)",
    sent: false,
  });
  // A run of an alert that is gone is dropped.
  await store.addRun("gone", { at: "2026-11-19T14:00:00.000Z", outcome: "true", ...run });
  const [first] = await store.list(SAM);
  if (first !== undefined) {
    const { lastRun: _lastRun, ...stored } = first;
    await store.update({
      ...stored,
      name: "Renamed",
      note: "Check the Meta campaigns",
      state: "paused",
      pausedReason: "Its check failed for 7 days.",
      app: "weekly-sales",
      updatedAt: "2026-11-19T15:00:00.000Z",
    });
  }
  await store.update(alert("never-made", SAM, "2026-11-19T15:00:00.000Z"));
  const expired = { state: "expired", pausedReason: null, updatedAt: EXPIRED_AT } as const;
  const paused = { state: "paused", pausedReason: "Too late", updatedAt: EXPIRED_AT } as const;
  const answers = {
    // A state is set only on an alert nobody changed since it was read.
    setState: [
      await store.setState("b", expired, B_MADE),
      await store.setState("b", paused, B_MADE),
      await store.setState("never-made", expired, B_MADE),
    ],
    sam: await store.list(SAM),
    everyone: (await store.list()).map(({ id }) => id),
    one: await store.get("c"),
    missing: await store.get("never-made"),
    runs: await store.runs("a", 10),
    newestRun: await store.runs("a", 1),
  };
  await store.forgetRuns("2026-11-19T00:00:00.000Z");
  const kept = await store.runs("a", 10);
  await store.remove("a");
  await store.remove("never-made");
  return {
    ...answers,
    keptAfterForget: kept.map(({ at }) => at),
    afterRemove: (await store.list()).map(({ id }) => id),
    runsAfterRemove: await store.runs("a", 10),
  };
}

const created = alert("a", SAM, "2026-11-18T12:00:00.000Z");

export const ALERT_ANSWERS = {
  setState: [true, false, false],
  sam: [
    {
      ...created,
      name: "Renamed",
      note: "Check the Meta campaigns",
      state: "paused",
      pausedReason: "Its check failed for 7 days.",
      app: "weekly-sales",
      updatedAt: "2026-11-19T15:00:00.000Z",
      lastRun: { at: "2026-11-19T14:00:00.000Z", outcome: "failed" },
    },
    { ...alert("b", SAM, B_MADE), state: "expired", updatedAt: EXPIRED_AT, lastRun: null },
  ],
  everyone: ["a", "b", "c"],
  one: { ...alert("c", MAYA, "2026-11-18T12:00:02.000Z"), lastRun: null },
  missing: undefined,
  runs: [
    {
      at: "2026-11-19T14:00:00.000Z",
      outcome: "failed",
      row: null,
      asOf: null,
      error: "Cube failed (500)",
      sent: false,
    },
    {
      at: "2026-11-18T14:00:00.000Z",
      outcome: "false",
      row: { triggered: false, value: 41_000 },
      asOf: "2026-11-18T05:00:00.000Z",
      error: null,
      sent: false,
    },
  ],
  newestRun: [
    {
      at: "2026-11-19T14:00:00.000Z",
      outcome: "failed",
      row: null,
      asOf: null,
      error: "Cube failed (500)",
      sent: false,
    },
  ],
  keptAfterForget: ["2026-11-19T14:00:00.000Z"],
  afterRemove: ["b", "c"],
  runsAfterRemove: [],
};
