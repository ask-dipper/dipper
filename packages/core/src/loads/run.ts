// A portable load-run schema shared by commands, draft checks, and run readers.
import Type, { type Static } from "typebox";
import { Waiting } from "./run-waiting.ts";

/** The ways both an ordinary run and a history load can end. */
export const EndStatus = Type.Enum(["succeeded", "failed", "canceled"]);
export type EndStatus = Static<typeof EndStatus>;

/** How a run stands, in Dipper's words. */
const LoadStatus = Type.Enum(["queued", "running", ...EndStatus.enum], {
  description: "How the run stands: queued, running, succeeded, failed, or canceled.",
});

/** One run of a load. */
export const LoadRun = Type.Object({
  id: Type.String({ description: "The run's id in Dagster." }),
  status: LoadStatus,
  startedAt: Type.Optional(
    Type.String({ description: "When the run started, as an ISO instant." }),
  ),
  endedAt: Type.Optional(Type.String({ description: "When the run ended, as an ISO instant." })),
  waiting: Type.Optional(Waiting),
});

export type LoadRun = Static<typeof LoadRun>;
