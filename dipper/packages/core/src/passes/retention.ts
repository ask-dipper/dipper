// Deletes what Dipper keeps for a set time (concept/privacy-and-retention.md). It needs neither an
// AI model nor a schedule of its own, so it runs wherever alerts do.
import { ALERT_TASK } from "../alerts/schema.ts";
import type { AlertStore } from "../alerts/store.ts";
import type { ChangeStore } from "../connections/changes.ts";
import type { RoutineTable } from "../routines/store.ts";
import type { WorkStore } from "../kernel/store.ts";

/** How long an alert's runs are kept, with the rows their checks returned. */
const ALERT_RUN_DAYS = 90;
/** How long finished work is kept, with its input and result, and what it changed in other tools. Its log stays. */
const WORK_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes the runs that are past their time, and says how many. */
export async function forgetOldRuns(
  stores: {
    readonly alerts: Pick<AlertStore, "forgetCopied">;
    readonly routines: Pick<RoutineTable, "forgetCopied">;
    readonly work: Pick<WorkStore, "forget">;
    readonly outsideChanges: Pick<ChangeStore, "forget">;
  },
  now: Date,
): Promise<number> {
  const before = (days: number): string => new Date(now.getTime() - days * DAY_MS).toISOString();
  const alerts = await stores.work.forget(before(ALERT_RUN_DAYS), ALERT_TASK);
  const copied = await stores.alerts.forgetCopied(before(ALERT_RUN_DAYS));
  const routines = await stores.routines.forgetCopied(before(WORK_DAYS));
  const work = await stores.work.forget(before(WORK_DAYS));
  const changes = await stores.outsideChanges.forget(before(WORK_DAYS));
  return alerts + copied + routines + work + changes;
}
