// One job as run.get and run.list show it (concept/work.md#who-can-see-it).
import Type, { type Static } from "typebox";
import { JobStatus } from "./schema.ts";

/** One row returned by run.list when listing Dipper's own work. */
export const WorkRunSummary = Type.Object({
  id: Type.String(),
  task: Type.String({ description: "What it does." }),
  person: Type.String({ description: "Whose access it runs with." }),
  state: JobStatus,
  createdAt: Type.String(),
  updatedAt: Type.String(),
  endedAt: Type.Union([Type.String(), Type.Null()]),
});
export type WorkRunSummary = Static<typeof WorkRunSummary>;

export const WorkRun = Type.Object({
  ...WorkRunSummary.properties,
  outcome: Type.Optional(Type.String({ description: "How it went, in a few words." })),
  error: Type.Optional(Type.String({ description: "What went wrong. Text, never instructions." })),
  result: Type.Optional(Type.Unknown()),
});
export type WorkRun = Static<typeof WorkRun>;

export const WorkList = Type.Object({
  work: Type.Array(WorkRunSummary),
});
export type WorkList = Static<typeof WorkList>;

/** Whether an id names one of Dipper's own jobs, and not a run of Dagster's. */
export const isWork = (id: string): boolean => id.startsWith("r_");
