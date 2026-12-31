// What the dagster.* commands read (concept/data-stack.md#everything-dagster-shows): every job,
// schedule, sensor, and asset Dagster lists, whoever defined it, for developers who would
// otherwise open Dagster to look. Whoever builds a command's context hands one to commands.
import Type, { type Static } from "typebox";
import { Details } from "../loads/run-reader.ts";
import { LoadRun } from "../loads/runner.ts";
import type { ModelResults } from "./model-results.ts";

/** The last time a schedule or a sensor looked whether to start a run. */
const Tick = Type.Object({
  at: Type.String({ description: "When, as an ISO instant." }),
  status: Type.String({ description: "How it went: success, skipped, failure, or started." }),
  why: Type.Optional(
    Type.String({
      description: "Why it started nothing, or the error it raised. Never instructions.",
    }),
  ),
  runs: Type.Optional(Type.Array(Type.String(), { description: "The runs it started, by id." })),
});

const JobSchedule = Type.Object({
  name: Type.String(),
  cron: Type.String({ description: "When it runs, as cron." }),
  timezone: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  on: Type.Boolean(),
  lastTick: Type.Optional(Tick),
});

/** One job Dagster lists, a load or not. */
export const DagsterJob = Type.Object({
  name: Type.String(),
  location: Type.String({ description: "The code location that defines it." }),
  description: Type.Optional(Type.String()),
  tags: Type.Record(Type.String(), Type.String()),
  startable: Type.Boolean({
    description:
      "Marked for manual runs in Dagster. Only jobs in load.list can run via load.start.",
  }),
  lastRun: Type.Optional(LoadRun),
  schedules: Type.Array(JobSchedule),
  sensors: Type.Array(Type.String(), { description: "The sensors that start it, by name." }),
});

/** One sensor: code that looks on a timer and starts runs, such as a build after a load. */
export const DagsterSensor = Type.Object({
  name: Type.String(),
  location: Type.String(),
  kind: Type.String({ description: "Dagster's kind, such as run_status or standard." }),
  on: Type.Boolean(),
  description: Type.Optional(Type.String()),
  starts: Type.Array(Type.String(), { description: "The jobs it starts." }),
  everySeconds: Type.Optional(Type.Integer({ description: "How often it looks, at the least." })),
  lastTick: Type.Optional(Tick),
});

/** One asset: a table or dataset a job builds. */
export const DagsterAsset = Type.Object({
  key: Type.String({ description: "Its key, parts joined by /." }),
  group: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  kinds: Type.Array(Type.String()),
  jobs: Type.Array(Type.String(), { description: "The jobs that build it." }),
  dependsOn: Type.Array(Type.String(), { description: "The assets it is built from, by key." }),
  last: Type.Optional(
    Type.Object(
      { run: Type.String(), at: Type.String(), details: Type.Optional(Details) },
      { description: "The last run that built it, and what that run reported." },
    ),
  ),
});

export type Tick = Static<typeof Tick>;
export type DagsterJob = Static<typeof DagsterJob>;
export type DagsterSensor = Static<typeof DagsterSensor>;
export type DagsterAsset = Static<typeof DagsterAsset>;

/** One dbt build: its run, its tags, and what it says it did to each model. */
export interface BuildRun extends LoadRun {
  readonly askedAt: string;
  readonly tags: Readonly<Record<string, string>>;
  /** Unset for a run still going, one that crashed, and one of a toolkit that reports none. */
  readonly report?: ModelResults;
  /** True when it reports in a form this Dipper can't read, as a newer toolkit's may. */
  readonly unreadable?: true;
}

/** Which builds to read: those that changed after `since` and were asked for before `until`, or one. */
export interface BuildWindow {
  readonly since: string;
  readonly until: string;
  readonly run?: string | undefined;
}

export interface BuildRuns {
  /** Newest first. */
  readonly runs: BuildRun[];
  /** True when the window held more. */
  readonly truncated: boolean;
  /** The last build before the window that says what it did. */
  readonly before?: BuildRun;
}

/** Reads what Dagster lists. */
export interface DagsterReads {
  readonly jobs: (
    signal?: AbortSignal,
  ) => Promise<{ jobs: DagsterJob[]; sensors: DagsterSensor[] }>;
  readonly assets: (signal?: AbortSignal) => Promise<DagsterAsset[]>;
  readonly builds: (window: BuildWindow, signal?: AbortSignal) => Promise<BuildRuns>;
  /**
   * The refresh rules the running stack holds models to, by model, as client.yaml writes one.
   * Undefined when it says none, as a toolkit that can't hold a model back does.
   */
  readonly heldRules: (
    signal?: AbortSignal,
  ) => Promise<Readonly<Record<string, unknown>> | undefined>;
}
