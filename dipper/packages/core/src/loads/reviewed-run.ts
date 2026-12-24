// What deletions that go preview, review, apply share: a run of the job that deletes, the rows its
// report counts, and the check that the person confirming is the one who just reviewed it.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { OneRun } from "./run-reader.ts";

/** How long a preview stands for the person who ran it. */
const REVIEW_MS = 15 * 60_000;

/** The label a report counts a table's removed rows under, before the table's name. */
const REMOVED = "removed:";

/** The run, refused when it is missing or another job's. */
export async function runOfJob(context: Context, id: string, job: string): Promise<OneRun> {
  const run = await context.runs?.get(id, context.signal);
  if (run?.job !== job) {
    throw new CommandError("not_found", `Dagster has no ${job} run with that ID.`);
  }
  return run;
}

/** What one step of the run reported, by label, or nothing. */
export function reportOf(run: OneRun, step: string): Readonly<Record<string, string>> {
  return run.reported?.find((each) => each.step === step)?.details ?? {};
}

/** The rows the report says went, or would go, by table. */
export function removedRows(fields: Readonly<Record<string, string>>): Record<string, number> {
  const rows: Record<string, number> = {};
  for (const [key, count] of Object.entries(fields)) {
    if (key.startsWith(REMOVED) && /^\d+$/u.test(count) && Number.isSafeInteger(Number(count))) {
      rows[key.slice(REMOVED.length)] = Number(count);
    }
  }
  return rows;
}

/** Whether the run is a preview this person ran that ended in the last 15 minutes. */
export function reviewedByCaller(context: Context, run: OneRun, mode: string | undefined): boolean {
  const age = context.now().getTime() - Date.parse(run.endedAt ?? "");
  return (
    mode === "preview" && run.startedBy === context.person.email && age >= 0 && age <= REVIEW_MS
  );
}
