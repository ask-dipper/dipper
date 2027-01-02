import type { RunStage } from "@dipper/core/browser";

interface Standing {
  readonly status: string;
  readonly stages?: readonly RunStage[];
}

/** What a running run does now, where something records it. */
export const stageOf = ({ status, stages }: Standing): RunStage | undefined =>
  status === "running" ? stages?.at(-1) : undefined;

/** A stage in a word or two, for a chip. */
export const STAGE_WORD: Readonly<Record<RunStage["stage"], string>> = {
  waiting: "Waiting",
  loading: "Loading",
  building: "Building models",
};

/** A run that has not reached a final state yet. */
export const inFlight = (status: string | undefined): boolean =>
  status === "queued" || status === "running";
