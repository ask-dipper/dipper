// One scenario for the alert store, which the stack test plays against Postgres.
import type { AlertRun } from "./schema.ts";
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

const created = alert("a", SAM, "2026-11-18T12:00:00.000Z");

const falseRun: AlertRun = {
  at: "2026-11-18T14:00:00.000Z",
  outcome: "false",
  row: { triggered: false, value: 41_000 },
  asOf: "2026-11-18T05:00:00.000Z",
  error: null,
  sent: false,
};

const failedRun: AlertRun = {
  at: "2026-11-19T14:00:00.000Z",
  outcome: "failed",
  row: null,
  asOf: null,
  error: "Cube failed (500)",
  sent: false,
};

/** Creates, changes, runs, and removes alerts, and reads it all back. */
export async function playAlerts(store: AlertStore): Promise<unknown> {
  await store.create(alert("b", SAM, B_MADE));
  await store.create(created);
  await store.create(alert("c", MAYA, "2026-11-18T12:00:02.000Z"));
  await store.addRun("a", falseRun);
  await store.addRun("a", failedRun);
  // A run of an alert that is gone is dropped.
  await store.addRun("gone", { ...falseRun, at: "2026-11-19T14:00:00.000Z", outcome: "true" });
  const [first] = await store.list(SAM);
  const updated: boolean[] = [];
  if (first !== undefined) {
    const { lastRun: _lastRun, ...stored } = first;
    const renamed: StoredAlert = {
      ...stored,
      name: "Renamed",
      note: "Check the Meta campaigns",
      state: "paused",
      pausedReason: "Its check failed for 7 days.",
      app: "weekly-sales",
      updatedAt: "2026-11-19T15:00:00.000Z",
    };
    updated.push(await store.update(renamed, first.updatedAt));
    updated.push(await store.update({ ...renamed, name: "Too late" }, first.updatedAt));
  }
  updated.push(await store.update(alert("never-made", SAM, B_MADE), B_MADE));
  const expired = { state: "expired", pausedReason: null, updatedAt: EXPIRED_AT } as const;
  const paused = { state: "paused", pausedReason: "Too late", updatedAt: EXPIRED_AT } as const;
  const answers = {
    // Settings are written only over an alert nobody changed since it was read.
    updated,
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

export const ALERT_ANSWERS = {
  updated: [true, false, false],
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
  runs: [failedRun, falseRun],
  newestRun: [failedRun],
  keptAfterForget: ["2026-11-19T14:00:00.000Z"],
  afterRemove: ["b", "c"],
  runsAfterRemove: [],
};
