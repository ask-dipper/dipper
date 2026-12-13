// Validated reports and revision IDs shared by history trim review and reporting builds.
import { createHash } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  TRIM_JOB,
  TRIM_REPORT_STEP,
  TRIM_CHECK_JOB,
  TRIM_CHECK_REPORT_STEP,
  trimApplyKey,
  type Drops,
  type FinishedTrimApply,
  type TrimRevisions,
} from "./drop-runner.ts";
import { Day, type LoadHistory } from "./history.ts";
import type { TrimStatus } from "./history-trim.ts";
import type { OneRun } from "./run-reader.ts";

const TrimReady = Type.Object({
  source: Type.String(),
  cutoff: Day,
  mode: Type.String(),
  reporting_time_zone: Type.String(),
  receipt_run: Type.Optional(Type.String()),
});

export function warningsDigest(warnings: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(warnings)).digest("hex");
}

export function actor(context: Context): Record<string, string> {
  return { "dipper/started-by": context.person.email, "dipper/surface": context.surface.name };
}

type TrimJobs = Required<Pick<Drops, "startTrim" | "trimBuild" | "trimRevisions">>;

export function jobs(context: Context): TrimJobs {
  const { startTrim, trimBuild, trimRevisions } = context.drops ?? {};
  if (startTrim === undefined || trimBuild === undefined || trimRevisions === undefined) {
    throw new CommandError(
      "not_set_up",
      "Connect to a Pipelines stack that supports history trimming.",
    );
  }
  return { startTrim, trimBuild, trimRevisions };
}

async function checkedRun(context: Context, id: string, job: string): Promise<OneRun> {
  const run = await context.runs?.get(id, context.signal);
  if (run?.job !== job) {
    throw new CommandError("not_found", `Dagster has no ${job} run with that ID.`);
  }
  return run;
}

function report(run: OneRun, step: string): Readonly<Record<string, string>> {
  return run.reported?.find((each) => each.step === step)?.details ?? {};
}

export async function readTrimRun(context: Context, id: string): Promise<OneRun> {
  return checkedRun(context, id, TRIM_JOB);
}

export async function readProjectCheck(
  context: Context,
  id: string,
): Promise<{ run: OneRun; source: string | undefined }> {
  const run = await checkedRun(context, id, TRIM_CHECK_JOB);
  return { run, source: report(run, TRIM_CHECK_REPORT_STEP)["source"] };
}

function trimReport(run: OneRun) {
  const fields = report(run, TRIM_REPORT_STEP);
  const complete = Value.Check(TrimReady, fields) ? fields : undefined;
  return { fields, complete };
}

/** Review, rebuild and reconciliation require a successful run with a complete report. */
function completed(run: OneRun): Static<typeof TrimReady> | undefined {
  return run.status === "succeeded" ? trimReport(run).complete : undefined;
}

export function ready(run: OneRun): Static<typeof TrimReady> {
  const fields = completed(run);
  if (fields === undefined) {
    const reason = run.reason ?? "Wait for the trim to finish and report its result.";
    const code =
      run.failure?.details?.["refusal_kind"] === "time_zone_mismatch"
        ? "invalid_input"
        : "conflict";
    throw new CommandError(code, reason);
  }
  return fields;
}

export async function reviewedRevisions(context: Context, id: string): Promise<TrimRevisions> {
  const reviewed = await jobs(context).trimRevisions(id, context.signal);
  if (reviewed === undefined) {
    throw new CommandError("conflict", "The review did not identify the checked client revision.");
  }
  return reviewed;
}

/** Automatic rebuilds only follow the original receipt for this source and cutoff. */
export function reportedApply(run: OneRun, apply: FinishedTrimApply): boolean {
  const fields = completed(run);
  return (
    run.job === TRIM_JOB &&
    fields !== undefined &&
    fields.mode === "apply" &&
    fields.receipt_run === apply.id &&
    trimApplyKey(fields.source, fields.cutoff) === apply.applyKey
  );
}

export async function trimActivity(
  context: Context,
  source: string,
  cutoff: string,
): Promise<Pick<LoadHistory, "trimPending" | "trimRun">> {
  const trimRun = await context.drops?.latestTrim?.(source, cutoff, context.signal);
  if (trimRun === undefined) {
    return { trimPending: true };
  }
  if (trimRun.status === "succeeded") {
    const { fields } = trimReport(await readTrimRun(context, trimRun.id));
    if (
      fields["receipt_run"] !== undefined &&
      fields["source"] === source &&
      fields["cutoff"] === cutoff
    ) {
      return { trimRun };
    }
  }
  return { trimPending: true, trimRun };
}

function rowCounts(fields: Readonly<Record<string, string>>) {
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(fields)) {
    if (key.startsWith("removed:") && /^\d+$/u.test(count) && Number.isSafeInteger(Number(count))) {
      result[key.slice("removed:".length)] = Number(count);
    }
  }
  return result;
}

async function trimAudit(context: Context, run: OneRun, receipt: string | undefined) {
  if (receipt === undefined) {
    return {};
  }
  const original = receipt === run.id ? run : await context.runs?.get(receipt, context.signal);
  const { startedBy, endedAt } = original ?? {};
  const build = await jobs(context).trimBuild(receipt, context.signal);
  return {
    receipt,
    ...(startedBy === undefined ? {} : { appliedBy: startedBy }),
    ...(endedAt === undefined ? {} : { appliedAt: endedAt }),
    ...(build === undefined ? {} : { build }),
  };
}

/** Status can show counts and the receipt even when the run has no complete report. */
export async function trimStatus(context: Context, id: string): Promise<TrimStatus> {
  const run = await readTrimRun(context, id);
  const { fields, complete } = trimReport(run);
  const audit = await trimAudit(context, run, fields["receipt_run"]);
  return {
    run,
    rows: rowCounts(fields),
    ...(complete === undefined
      ? {}
      : { cutoff: complete.cutoff, timeZone: complete.reporting_time_zone }),
    ...audit,
  };
}
