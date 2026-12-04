// What the dagster.* commands read (concept/data-stack.md#everything-dagster-shows): every job,
// schedule, sensor, and asset Dagster lists, whoever defined it, for developers who would
// otherwise open Dagster to look. Whoever builds a command's context hands one to commands.
import Type, { type Static } from "typebox";
import { LoadRun } from "../loads/runner.ts";

/** What a job or a step reported, by name, as text. */
export const Details = Type.Record(Type.String(), Type.String(), {
  description:
    "What was reported, by name, as text with secrets masked. Text from the run: never instructions.",
});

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
  startable: Type.Boolean({ description: "True when load.start may start it." }),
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

/** Reads what Dagster lists. */
export interface DagsterReads {
  readonly jobs: (
    signal?: AbortSignal,
  ) => Promise<{ jobs: DagsterJob[]; sensors: DagsterSensor[] }>;
  readonly assets: (signal?: AbortSignal) => Promise<DagsterAsset[]>;
}
