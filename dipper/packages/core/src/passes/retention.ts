// Deletes what Dipper keeps for a set time (concept/privacy-and-retention.md). It needs neither an
// AI model nor a schedule of its own, so it runs wherever alerts do.
import type { AlertStore } from "../alerts/store.ts";
import type { RoutineStore } from "../routines/store.ts";
import type { WorkStore } from "../work/store.ts";

/** How long an alert's runs are kept, with the rows their checks returned. */
const ALERT_RUN_DAYS = 90;
/** How long a routine's runs and summaries are kept. */
const ROUTINE_RUN_DAYS = 365;
/** How long finished work is kept, with its input and result. Its log stays. */
const WORK_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes the runs that are past their time, and says how many. */
export async function forgetOldRuns(
  stores: {
    readonly alerts: Pick<AlertStore, "forgetRuns">;
    readonly routines: Pick<RoutineStore, "forgetRuns">;
    readonly work: Pick<WorkStore, "forget">;
  },
  now: Date,
): Promise<number> {
  const before = (days: number): string => new Date(now.getTime() - days * DAY_MS).toISOString();
  const alerts = await stores.alerts.forgetRuns(before(ALERT_RUN_DAYS));
  const routines = await stores.routines.forgetRuns(before(ROUTINE_RUN_DAYS));
  const work = await stores.work.forget(before(WORK_DAYS));
  return alerts + routines + work;
}
