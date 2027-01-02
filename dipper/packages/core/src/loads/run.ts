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

/** What a run did from one moment until the next, or until it ended. */
export const RunStage = Type.Object({
  stage: Type.Enum(["waiting", "loading", "building"], {
    description:
      "waiting for its turn, loading the source's data, or building models on what it loaded.",
  }),
  at: Type.String({ description: "When this began, as an ISO instant." }),
  why: Type.Optional(Type.String({ description: "Why it waits, in a sentence." })),
});
export type RunStage = Static<typeof RunStage>;

/** One run of a load. */
export const LoadRun = Type.Object({
  id: Type.String({ description: "The run's id in Dagster." }),
  status: LoadStatus,
  startedAt: Type.Optional(
    Type.String({ description: "When the run started, as an ISO instant." }),
  ),
  endedAt: Type.Optional(Type.String({ description: "When the run ended, as an ISO instant." })),
  waiting: Type.Optional(Waiting),
  stages: Type.Optional(
    Type.Array(RunStage, {
      description:
        "What the run did since it started, oldest first. A running run is in the last one, so it can be waiting. Unset where nothing records it.",
    }),
  ),
});

export type LoadRun = Static<typeof LoadRun>;
