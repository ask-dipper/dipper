// What every deletion that works as preview, review and apply reads of its Dipper Connectors runs:
// the run itself, one step's report, the rows it counted, and whether the caller just reviewed it.
import { personKey, personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { OneRun } from "./run-reader.ts";

/** How long a preview stands before the person must review it again. */
const REVIEW_MS = 15 * 60_000;

/** The run, refused where it is another job's. `peek` leaves out its reports, so it reads no events. */
export async function checkedRun(
  context: Context,
  id: string,
  job: string,
  how: "get" | "peek" = "get",
): Promise<OneRun> {
  const run = await context.runs?.[how](id, context.signal);
  if (run?.job !== job) {
    throw new CommandError("not_found", `Dagster has no ${job} run with that ID.`);
  }
  return run;
}

/** What one step of the run reported, or nothing where it hasn't. */
export function reportOf(run: OneRun, step: string): Readonly<Record<string, string>> {
  return run.reported?.find((each) => each.step === step)?.details ?? {};
}

/** The rows a report counted, by table. */
export function removedRows(fields: Readonly<Record<string, string>>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(fields)) {
    if (key.startsWith("removed:") && /^\d+$/u.test(count) && Number.isSafeInteger(Number(count))) {
      result[key.slice("removed:".length)] = Number(count);
    }
  }
  return result;
}

/** Whether the run is a preview the caller started, and it ended within the time a review stands. */
export function reviewedByCaller(context: Context, run: OneRun, mode: string | undefined): boolean {
  const age = context.now().getTime() - Date.parse(run.endedAt ?? "");
  return (
    run.startedBy !== undefined &&
    personKey(run.startedBy) === personOf(context) &&
    mode === "preview" &&
    age >= 0 &&
    age <= REVIEW_MS
  );
}
