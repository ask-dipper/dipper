// The steps of one path and what runs them: each step calls Dipper's commands as a person would
// and says what it saw, or fails with what it expected. A path stops at its first failed step,
// since each step builds on the one before, and the steps after it are reported as not run.
import { DEVELOPER, type Call, type Dipper } from "./dipper.ts";

/** A step's failure: what it expected and what it got instead. */
export class StepFailed extends Error {}

/** The value a command should have returned, or a failed step that says what is missing. */
export function need(value: string | undefined, what: string): string {
  if (value === undefined) {
    throw new StepFailed(`Dipper did not report ${what}.`);
  }
  return value;
}

/** How often a wait looks again. */
const POLL_MS = 5000;

/** What a step works with. */
export interface Kit {
  /** Runs a command and returns its result, failing the step with the command's own error. */
  readonly ok: (call: Call) => Promise<unknown>;
  /** Runs a command that may fail, and returns its envelope. */
  readonly call: Dipper;
  /**
   * Looks again and again until the probe returns something, and returns it. The probe throws
   * StepFailed to stop waiting, as when a run failed.
   */
  readonly until: <T>(what: string, probe: () => Promise<T | undefined>) => Promise<T>;
}

export interface Step {
  readonly name: string;
  /** Returns what it saw, in a sentence, for the report. */
  readonly run: (kit: Kit) => Promise<string>;
}

export interface StepReport {
  readonly name: string;
  readonly outcome: "passed" | "failed" | "not run";
  readonly said: string;
  readonly seconds: number;
}

export interface PathReport {
  readonly path: string;
  readonly passed: boolean;
  readonly steps: readonly StepReport[];
}

const sleep = async (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

/** The kit's commands and waits, over one way of calling Dipper. */
export function kitFor(call: Dipper, timeoutMs: number): Kit {
  const until: Kit["until"] = async (what, probe) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = await probe();
      if (found !== undefined) {
        return found;
      }
      if (Date.now() >= deadline) {
        const minutes = Math.round(timeoutMs / 60_000);
        throw new StepFailed(`Waited ${String(minutes)} minutes for ${what}.`);
      }
      await sleep(POLL_MS);
    }
  };
  const ok: Kit["ok"] = async (each) => {
    const reply = await call(each);
    if (!reply.ok) {
      throw new StepFailed(
        `${each.command} as ${DEVELOPER} failed (${reply.code}): ${reply.message}`,
      );
    }
    return reply.result;
  };
  return { call, ok, until };
}

async function runStep(step: Step, kit: Kit): Promise<StepReport> {
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 1000);
  try {
    const said = await step.run(kit);
    return { name: step.name, outcome: "passed", said, seconds: seconds() };
  } catch (error) {
    if (error instanceof StepFailed) {
      return { name: step.name, outcome: "failed", said: error.message, seconds: seconds() };
    }
    throw error;
  }
}

/** Runs a path's steps in order, stopping at the first that fails. Each one is told as it ends. */
export async function runPath(
  path: string,
  steps: readonly Step[],
  { kit, tell }: { readonly kit: Kit; readonly tell: (step: StepReport) => void },
): Promise<PathReport> {
  const reports: StepReport[] = [];
  let failed = false;
  for (const step of steps) {
    const report: StepReport = failed
      ? { name: step.name, outcome: "not run", said: "An earlier step failed.", seconds: 0 }
      : await runStep(step, kit);
    failed ||= report.outcome === "failed";
    reports.push(report);
    tell(report);
  }
  return { path, passed: !failed, steps: reports };
}
