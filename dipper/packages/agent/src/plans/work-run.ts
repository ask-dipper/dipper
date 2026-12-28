// Syncs a chat plan to a backing long-running kernel run (concept/chat.md#plans, concept/work.md).
import type { Envelope } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Plan, PlanStep } from "../browser.ts";

interface WorkStep {
  readonly title: string;
  readonly status: PlanStep["status"];
  readonly run?: string;
}

const RunIdResult = Type.Object({ id: Type.String({ pattern: "^r_" }) });

export interface SyncRunInput {
  readonly plan: Plan;
  readonly conversationId: string;
  readonly callId: string;
  /** Explicitly requested run ID (e.g. resuming work from another conversation). */
  readonly requestedRun: string | undefined;
  /** Previously tracked run ID for this conversation's active plan, if any. */
  readonly activeRun: string | undefined;
  readonly runCommand: (name: string, input: unknown) => Promise<Envelope>;
}

export interface SyncRunResult {
  /** The backing kernel run ID, if persisted. */
  readonly workRun?: string;
  /** The run ID to keep in ActiveWorkDoc (undefined clears it once all steps are done). */
  readonly nextActiveRun?: string;
  /** Non-empty when an explicitly requested workRun could not be updated. */
  readonly problem?: string;
}

const toWorkSteps = (plan: Plan): WorkStep[] =>
  plan.steps.map(({ text, status, run }) => ({
    title: text,
    status,
    ...(run === undefined ? {} : { run }),
  }));

const allDone = (plan: Plan): boolean =>
  plan.steps.length > 0 && plan.steps.every(({ status }) => status === "done");

async function startNew(
  input: SyncRunInput,
  steps: readonly WorkStep[],
  finished: boolean,
): Promise<SyncRunResult> {
  const key = `plan-${input.conversationId}-${input.callId}`.slice(0, 120);
  const envelope = await input.runCommand("run.start", {
    title: input.plan.title,
    key,
    origin: `chat:${input.conversationId}`,
    steps,
    artifacts: [{ kind: "conversation", id: input.conversationId }],
  });
  if (!envelope.ok || !Value.Check(RunIdResult, envelope.result)) {
    return {};
  }
  const workRun = envelope.result.id;
  return finished ? { workRun } : { workRun, nextActiveRun: workRun };
}

async function updateExisting(
  runId: string,
  input: SyncRunInput,
  steps: readonly WorkStep[],
  finished: boolean,
): Promise<SyncRunResult> {
  const envelope = await input.runCommand("run.update", {
    run: runId,
    title: input.plan.title,
    steps,
  });
  if (envelope.ok) {
    return finished ? { workRun: runId } : { workRun: runId, nextActiveRun: runId };
  }
  if (input.requestedRun !== undefined) {
    return { problem: envelope.error.message };
  }
  return startNew(input, steps, finished);
}

/** Creates or updates the backing kernel run for a chat plan. */
export async function syncPlanRun(input: SyncRunInput): Promise<SyncRunResult> {
  const steps = toWorkSteps(input.plan);
  const finished = allDone(input.plan);
  const target = input.requestedRun ?? input.activeRun;
  return target === undefined
    ? startNew(input, steps, finished)
    : updateExisting(target, input, steps, finished);
}
