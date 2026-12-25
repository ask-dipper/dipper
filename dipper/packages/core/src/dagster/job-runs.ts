// A run as Dagster lists it under a job or a schedule, in Dipper's words, and how long such runs
// usually take (concept/data-stack.md#loading).
import Type, { type Static } from "typebox";
import type { LoadRun } from "../loads/runner.ts";
import { Nullable, Tags } from "./reply.ts";

/** Dagster's times are seconds since 1970. */
export const instant = (seconds: number): string => new Date(seconds * 1000).toISOString();

/** A run as Dagster lists it. */
export const Run = Type.Object({
  runId: Type.String(),
  status: Type.String(),
  startTime: Nullable(Type.Number()),
  endTime: Nullable(Type.Number()),
});

/** A run with its job, when it was asked for, its tags, and whether it can be canceled. */
export const ListedRun = Type.Object({
  ...Run.properties,
  jobName: Type.String(),
  creationTime: Type.Number(),
  /** Whether this connection may cancel it. */
  hasTerminatePermission: Type.Boolean(),
  tags: Tags,
});

/** What starts runs: a job, or one of its schedules. */
export interface Runner {
  readonly job: string;
  readonly schedule?: string;
}

/** The filter that finds a job's runs with this tag. */
export const taggedRuns = (job: string, key: string, value: string): Record<string, unknown> => ({
  pipelineName: job,
  tags: [{ key, value }],
});

type DagsterRun = Static<typeof Run>;

const STATUSES: Readonly<Record<string, LoadRun["status"]>> = {
  QUEUED: "queued",
  NOT_STARTED: "queued",
  MANAGED: "queued",
  STARTING: "running",
  STARTED: "running",
  CANCELING: "running",
  SUCCESS: "succeeded",
  FAILURE: "failed",
  CANCELED: "canceled",
};

/** A run in Dipper's words. A status Dagster adds later reads as running. */
export function runOf({ runId, status, startTime, endTime }: DagsterRun): LoadRun {
  return {
    id: runId,
    status: STATUSES[status] ?? "running",
    ...(typeof startTime === "number" ? { startedAt: instant(startTime) } : {}),
    ...(typeof endTime === "number" ? { endedAt: instant(endTime) } : {}),
  };
}

/** How long a run that succeeded took, in seconds, or nothing for any other run. */
function secondsOf({ status, startTime, endTime }: DagsterRun): number[] {
  return status === "SUCCESS" && typeof startTime === "number" && typeof endTime === "number"
    ? [Math.max(0, endTime - startTime)]
    : [];
}

/** The newest run and the average length of those that succeeded, from the newest runs listed. */
export function recentOf(runs: readonly DagsterRun[] = []): {
  readonly lastRun?: LoadRun;
  readonly usualSeconds?: number;
} {
  const [last] = runs;
  const took = runs.flatMap(secondsOf);
  const sum = took.reduce((total, seconds) => total + seconds, 0);
  return {
    ...(last === undefined ? {} : { lastRun: runOf(last) }),
    ...(took.length === 0 ? {} : { usualSeconds: Math.round(sum / took.length) }),
  };
}
