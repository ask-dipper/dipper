// Validated reports and revision IDs shared by history trim review and reporting builds.
import { createHash } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { TRIM_REPORT_STEP, type Drops, type TrimRevisions } from "./drop-runner.ts";
import { Day } from "./history.ts";
import { report } from "./history-trim-configuration.ts";
import type { OneRun } from "./run-reader.ts";

export const TrimReady = Type.Object({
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

export function ready(run: OneRun): Static<typeof TrimReady> {
  const fields = report(run, TRIM_REPORT_STEP);
  if (run.status !== "succeeded" || !Value.Check(TrimReady, fields)) {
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
