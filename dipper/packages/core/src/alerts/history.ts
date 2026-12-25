// What an alert's runs say of it. The kernel keeps the runs, and the alert's own table keeps none.
import { Value } from "typebox/value";
import { isOver, type Run } from "../kernel/schema.ts";
import type { WorkStore } from "../kernel/store.ts";
import { AlertResult, AlertWork, type Alert, type AlertRun, type StoredAlert } from "./schema.ts";
import type { AlertStore, AlertTable } from "./store.ts";

/** Names an alert as what a run came from. */
export const originOf = (alert: string): string => `alert:${alert}`;

/** A run that is going, or that only paused its alert, says nothing, so a few more are read. */
const SILENT = 5;

/** A run as its owner reads it, or undefined while it goes or when it checked nothing. */
function runOf(run: Run): AlertRun | undefined {
  if (!isOver(run) || !Value.Check(AlertWork, run.input)) {
    return undefined;
  }
  if (Value.Check(AlertResult, run.result)) {
    return run.result.run ?? undefined;
  }
  const none = { row: null, asOf: null, sent: false } as const;
  return { at: run.input.at, outcome: "failed", ...none, error: "Dipper couldn't run it." };
}

async function withLast(work: WorkStore, alerts: readonly StoredAlert[]): Promise<Alert[]> {
  const newest = await work.newest(
    alerts.map(({ id }) => originOf(id)),
    SILENT,
  );
  return alerts.map((alert) => {
    const last = newest
      .filter(({ origin }) => origin === originOf(alert.id))
      .flatMap((run) => runOf(run) ?? [])
      .at(0);
    return { ...alert, lastRun: last ? { at: last.at, outcome: last.outcome } : null };
  });
}

/** The alerts, with what the kernel's runs say of each. */
export const withAlertRuns = (table: AlertTable, work: WorkStore): AlertStore => ({
  ...table,
  get: async (id) => {
    const alert = await table.get(id);
    return alert === undefined ? undefined : (await withLast(work, [alert])).at(0);
  },
  list: async (owner) => withLast(work, await table.list(owner)),
  runs: async (id, limit) =>
    (await work.newest([originOf(id)], limit + SILENT))
      .flatMap((run) => runOf(run) ?? [])
      .slice(0, limit),
});

/** How many runs to look back over for one that told its owner: a day of an hourly alert. */
const DAY = 24;

/** Whether a run found the check true and had that to tell its owner, for the first time or again. */
const toldTrue = ({ result }: Run): boolean =>
  Value.Check(AlertResult, result) && result.message && result.run?.outcome === "true";

/** The newest run since then that found something to tell its owner of, if there is one. */
export async function turnedTrue(
  work: WorkStore,
  alert: string,
  since: Date,
): Promise<Run | undefined> {
  const runs = await work.newest([originOf(alert)], DAY);
  return runs.find((run) => run.ended !== null && new Date(run.ended) > since && toldTrue(run));
}

/** The runs of the alert's check that are still going, newest first. */
export async function going(work: WorkStore, alert: string): Promise<Run[]> {
  const runs = await work.newest([originOf(alert)], SILENT);
  return runs.filter((run) => !isOver(run) && !run.stuck);
}
