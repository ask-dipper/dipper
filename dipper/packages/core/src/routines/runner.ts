// Port between core routine commands/scheduler and @dipper/agent so core stays Pi-free.
import type { Routine, RoutineContinuation } from "./schema.ts";

/** Latest non-empty summary from this recurring routine's earlier runs, passed strictly as data. */
export interface PreviousRoutineRun {
  readonly at: string;
  readonly outcome: "ran" | "quiet";
  readonly summary: string;
}

/** Waiting can pause a recurring routine after seven days. Reaching a limit cannot. */
export type RoutineWait = "busy" | "question" | "followed_run";
/** Which limit skipped a run: the workspace's, the host's for their AI keys, or the owner's. */
export type RoutineLimit = "ceiling" | "host_limit" | "person_limit";
export type RoutineSkipReason = RoutineWait | RoutineLimit;

/** A skip or a failure before a turn started has no summary or AI spend. */
export type RoutineNotStarted =
  | {
      readonly outcome: "skipped";
      readonly conversation: string;
      readonly reason: RoutineSkipReason;
      /** What an admin or the owner can do about it now. Left out, the reason's own words. */
      readonly error?: string;
    }
  | {
      readonly outcome: "failed";
      readonly conversation: string | null;
      readonly error: string;
      /** A permanent failure, such as a deleted conversation, pauses a recurring routine. */
      readonly fatal: boolean;
    };

/** Chat is off, so the routine stays as it is, still due. This is no run, and nothing records it. */
export interface RoutineHeld {
  readonly outcome: "held";
  readonly conversation: string | null;
  /** Why there is no chat, and who can change that. */
  readonly error: string;
}

/** A turn that started can wait, report, stay quiet or fail. It cannot be skipped. */
export type RoutineTurnResult = {
  readonly conversation: string;
  readonly costUsd: number;
} & (
  | {
      readonly outcome: "waiting";
      readonly summary: null;
      readonly error: null;
      readonly continuation: RoutineContinuation;
      readonly questionId?: string;
    }
  | { readonly outcome: "ran" | "quiet"; readonly summary: string | null; readonly error: null }
  | { readonly outcome: "failed"; readonly summary: null; readonly error: string }
);

export type RoutineRunResult = RoutineNotStarted | RoutineTurnResult;

/** Only a turn that started has a result still to come. */
export type RoutineStart =
  | RoutineNotStarted
  | RoutineHeld
  | { readonly conversation: string; readonly settled: Promise<RoutineTurnResult> };

export interface RoutineTrigger {
  readonly thread: string;
  readonly message: string;
  readonly sender: string;
  readonly subject: string;
  readonly text: string;
}

export interface RoutineRunOptions {
  readonly trigger?: RoutineTrigger | undefined;
  readonly requestId: string;
  readonly at: Date;
  readonly previousRun?: PreviousRoutineRun | undefined;
  /** Optional callback invoked when a background-started run finishes (used by routine.run). */
  readonly onSettled?: (result: RoutineTurnResult) => Promise<void>;
}

export interface RoutineRunner {
  readonly createConversation: (owner: string, title: string) => Promise<string>;
  readonly hasConversation: (owner: string, conversationId: string) => Promise<boolean>;
  readonly start: (routine: Routine, options: RoutineRunOptions) => Promise<RoutineStart>;
  /** Posts a Dipper note into the routine's conversation (for example when Dipper pauses it). */
  readonly postNote?: (
    routine: Routine,
    note: { readonly at: Date; readonly requestId: string; readonly reason: string },
  ) => Promise<void>;
}
