// Deletes what Dipper keeps for a set time (concept/privacy-and-retention.md). It needs neither an
// AI model nor a schedule of its own, so it runs wherever checks do.
import { forgetResults } from "../functions/results-folder.ts";
import { FUNCTION_TASK } from "../functions/background.ts";
import { CHECK_TASK } from "../routines/schema.ts";
import { KEPT_RECORD_DAYS } from "../apps/custom/draft-records.ts";
import type { CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { AuditStore } from "../usage/audit.ts";
import type { RoutineTable } from "../routines/store.ts";
import type { WorkStore } from "../kernel/store.ts";

/** How long a check's runs are kept, with the rows they returned. */
const CHECK_RUN_DAYS = 90;
/** How long a function's run is kept, with what it returned. */
const FUNCTION_RUN_DAYS = 7;
/** How long finished work is kept, with its input and result, and the words of what functions changed in other tools. The log stays. */
const WORK_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes the runs and draft records and clears the words past their time, and says how many. */
export async function forgetOldRuns(
  stores: {
    readonly routines: Pick<RoutineTable, "forgetCopied">;
    readonly work: Pick<WorkStore, "forget">;
    readonly audit?: Pick<AuditStore, "clearChanges"> | undefined;
    /** Where function.write leaves results for a load. */
    readonly resultsDir?: string | undefined;
    readonly customState?: Pick<CustomAppStateStore, "forgetKept"> | undefined;
  },
  now: Date,
): Promise<number> {
  const before = (days: number): string => new Date(now.getTime() - days * DAY_MS).toISOString();
  const checks = await stores.work.forget(before(CHECK_RUN_DAYS), CHECK_TASK);
  const functions = await stores.work.forget(before(FUNCTION_RUN_DAYS), FUNCTION_TASK);
  const routines = await stores.routines.forgetCopied(before(WORK_DAYS));
  const work = await stores.work.forget(before(WORK_DAYS));
  const changes = (await stores.audit?.clearChanges(before(WORK_DAYS))) ?? 0;
  const records = (await stores.customState?.forgetKept(before(KEPT_RECORD_DAYS))) ?? 0;
  const results = stores.resultsDir === undefined ? 0 : await forgetResults(stores.resultsDir, now);
  return results + checks + functions + routines + work + changes + records;
}
