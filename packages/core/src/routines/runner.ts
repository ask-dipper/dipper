// Port between core routine commands/scheduler and @dipper/agent so core stays Pi-free.
import type { Routine, RoutineRunOutcome } from "./schema.ts";

/** Latest non-empty summary from this recurring routine's earlier runs, passed strictly as data. */
export interface PreviousRoutineRun {
  readonly at: string;
  readonly outcome: "ran" | "quiet";
  readonly summary: string;
}

export interface RoutineRunResult {
  readonly outcome: RoutineRunOutcome;
  readonly conversation: string | null;
  readonly summary: string | null;
  readonly error: string | null;
  readonly costUsd: number | null;
  /** True when the failure is permanent (e.g. deleted conversation or unavailable skill) and should pause a recurring routine. */
  readonly fatal?: boolean;
  /** Distinguishes AI ceiling skips from busy/waiting skips so recurring guardrails treat them accurately. */
  readonly skipKind?: "ceiling" | "busy";
}

export interface StartedRoutineRun {
  readonly status: "started" | "skipped" | "failed";
  readonly conversation: string | null;
  readonly error?: string | null;
  readonly settled: Promise<RoutineRunResult>;
}

export interface RoutineRunOptions {
  readonly requestId: string;
  readonly at: Date;
  readonly previousRun?: PreviousRoutineRun | undefined;
  /** Optional callback invoked when a background-started run finishes (used by routine.run). */
  readonly onSettled?: (result: RoutineRunResult) => Promise<void>;
}

export interface RoutineRunner {
  readonly createConversation: (owner: string, title: string) => Promise<string>;
  readonly hasConversation: (owner: string, conversationId: string) => Promise<boolean>;
  readonly start: (routine: Routine, options: RoutineRunOptions) => Promise<StartedRoutineRun>;
  /** Posts a Dipper note into the routine's conversation (for example when Dipper pauses it). */
  readonly postNote?: (
    routine: Routine,
    note: { readonly at: Date; readonly requestId: string; readonly reason: string },
  ) => Promise<void>;
}
