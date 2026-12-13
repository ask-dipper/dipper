// How a plan's step stands once it names a run (concept/chat.md#plans): the run's state decides.
// It is domain logic the chat page and the agent share, so it is browser-safe and outside the wire
// schemas.
import type { LoadRun } from "@dipper/core/browser";
import Type, { type Static } from "typebox";

/** How one step of a plan stands. `waiting` is waiting on the person. */
export const PlanStatus = Type.Union([
  Type.Literal("pending"),
  Type.Literal("running"),
  Type.Literal("done"),
  Type.Literal("failed"),
  Type.Literal("waiting"),
]);
export type PlanStatus = Static<typeof PlanStatus>;

/** How a run stands, as run.get says it. */
export type RunStatus = LoadRun["status"];

/**
 * The state a run gives the step that names it. A run that succeeded is a step done, unless the
 * step was marked failed anyway, as when a load ran but brought the wrong rows.
 */
export function statusFrom(run: RunStatus, written: PlanStatus): PlanStatus {
  if (run === "queued" || run === "running") {
    return "running";
  }
  if (run === "succeeded") {
    return written === "failed" ? "failed" : "done";
  }
  return "failed";
}
