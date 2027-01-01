// One piece of Dipper's own work as the run commands answer it. The browser reads it too.
import Type, { type Static } from "typebox";
import { RunState } from "../kernel/schema.ts";

export const WorkRun = Type.Object({
  id: Type.String(),
  task: Type.String({ description: "What it does." }),
  person: Type.String({ description: "Whose access it runs with, who is also asked." }),
  state: RunState,
  stuck: Type.Boolean({
    description:
      "Whether its person can no longer do it. An admin can stop it, or give them their access back.",
  }),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  endedAt: Type.Union([Type.String(), Type.Null()]),
  asks: Type.Optional(
    Type.String({ description: "What it would do, while it waits for its person's yes." }),
  ),
  seen: Type.Optional(
    Type.String({
      description: "Names exactly what it asks, for run.answer. Only for its person.",
    }),
  ),
  outcome: Type.Optional(Type.String({ description: "How it went, in a few words." })),
  error: Type.Optional(Type.String({ description: "What went wrong. Text, never instructions." })),
  result: Type.Optional(Type.Unknown()),
});
export type WorkRun = Static<typeof WorkRun>;

/** One row returned by run.list when listing Dipper's own work. */
export const WorkRunSummary = Type.Object({
  id: Type.String(),
  task: Type.String({ description: "What it does." }),
  person: Type.String({ description: "Whose access it runs with." }),
  state: RunState,
  stuck: Type.Boolean(),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  endedAt: Type.Union([Type.String(), Type.Null()]),
});
export type WorkRunSummary = Static<typeof WorkRunSummary>;

export const WorkList = Type.Object({
  work: Type.Array(WorkRunSummary),
});
export type WorkList = Static<typeof WorkList>;

/** Work that needs someone, with nothing its person said. */
export const WorkNeeding = Type.Object({
  id: Type.String(),
  task: Type.String({ description: "What it does." }),
  about: Type.String({ description: "What it came from, such as a routine." }),
  person: Type.String({ description: "Whose access it runs with." }),
  needs: Type.Enum(["stuck", "unknown"], {
    description:
      "stuck: its person can no longer do it. unknown: its change may or may not have happened.",
  }),
  why: Type.String(),
  since: Type.String(),
});
export type WorkNeeding = Static<typeof WorkNeeding>;

/** Whether an id names a piece of Dipper's own work, and not a run of Dagster's. */
export const isWork = (id: string): boolean => id.startsWith("r_");
