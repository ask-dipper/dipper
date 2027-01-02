// Reads the latest report of Dipper Connectors' dbt_check_sweep from Dagster (loads/check-tables.ts).
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { parsedJson } from "../json.ts";
import { SWEEP_JOB, type CheckTable, type CheckTables } from "../loads/check-tables.ts";
import type { Ask } from "./ask.ts";
import { readCheck, reported, type CheckedRun } from "./checks.ts";
import { instant } from "./job-runs.ts";
import { Nullable } from "./reply.ts";
import { oneLine } from "./run-logs.ts";

/** One build as Dipper Connectors reports it, with nulls for what it can't say. */
const Build = Type.Object({
  namespace: Type.String(),
  name: Nullable(Type.String()),
  state: Type.Enum(["active", "kept", "recent", "expired", "unmatched", "failed", "dropped"]),
  run: Nullable(Type.String()),
  status: Nullable(Type.String()),
  ended: Nullable(Type.String()),
  expires: Nullable(Type.String()),
  bytes: Nullable(Type.Integer()),
  problem: Nullable(Type.String()),
});
type Build = Static<typeof Build>;

/** What Dipper reads of each build, which the contract must publish. */
export const BUILD_FIELDS = Object.keys(Build.properties);

const STATUS: ReadonlyMap<string, NonNullable<CheckTable["status"]>> = new Map([
  ["SUCCESS", "succeeded"],
  ["FAILURE", "failed"],
  ["CANCELED", "canceled"],
]);

/** The latest check of it: its run, how it ended and when. */
function latestOf({ run, status, ended }: Build): Pick<CheckTable, "run" | "status" | "endedAt"> {
  const how = STATUS.get(status ?? "");
  return {
    ...(typeof run === "string" ? { run } : {}),
    ...(how === undefined ? {} : { status: how }),
    ...(typeof ended === "string" ? { endedAt: ended } : {}),
  };
}

function tableOf(build: Build, state: CheckTable["state"]): CheckTable {
  const { namespace, name, expires, bytes, problem } = build;
  const waits = state === "kept" || state === "recent";
  return {
    namespace,
    state,
    ...(typeof name === "string" ? { name } : {}),
    ...latestOf(build),
    ...(waits && typeof expires === "string" ? { expiresAt: expires } : {}),
    ...(typeof bytes === "number" ? { bytes } : {}),
    ...(typeof problem === "string" ? { problem: oneLine(problem) } : {}),
  };
}

/** The run's report, or undefined where it ended before it made one. */
function tablesOf(checked: CheckedRun | undefined): CheckTables | undefined {
  const { entries } = reported(checked?.event);
  const builds = parsedJson(entries.find(({ label }) => label === "builds")?.jsonString ?? "");
  if (checked === undefined || !Value.Check(Type.Array(Build), builds)) {
    return undefined;
  }
  const { endTime } = checked.run;
  const checks = builds.flatMap((build) =>
    build.state === "dropped" ? [] : [tableOf(build, build.state)],
  );
  return {
    ...(typeof endTime === "number" ? { asOf: instant(endTime) } : {}),
    deletes: entries.find(({ label }) => label === "drops")?.boolValue === true,
    checks: checks.sort((one, other) => (other.bytes ?? 0) - (one.bytes ?? 0)),
  };
}

/** The latest report. A run that failed to drop something still reports; one that broke doesn't. */
export async function latestTables(
  ask: Ask,
  signal: AbortSignal | undefined,
): Promise<CheckTables> {
  const ended = async (statuses: readonly string[]) =>
    tablesOf(await readCheck(ask, { pipelineName: SWEEP_JOB, statuses }, signal));
  return (await ended(["SUCCESS", "FAILURE"])) ?? (await ended(["SUCCESS"])) ?? { checks: [] };
}
