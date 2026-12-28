// Port between core routine commands/scheduler and @dipper/agent so core stays Pi-free.
import type { Caller } from "../kernel/types.ts";
import type { CheckResult } from "./checks/schema.ts";
import type { Checking, RoutineTurn, StoredRoutine } from "./schema.ts";

/** Latest non-empty summary from this recurring routine's earlier runs, passed strictly as data. */
export interface PreviousRoutineRun {
  readonly at: string;
  readonly outcome: "ran" | "quiet";
  readonly summary: string;
}

/** Output of a routine's deterministic task step, passed to its AI turn strictly as data. */
export interface RoutineTaskOutput {
  readonly name: string;
  readonly text: string;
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

/** How a turn that started stands once it is idle: it waits, or it is over. */
export type RoutineTurnResult = {
  readonly conversation: string;
  readonly costUsd: number;
} & (
  | {
      readonly outcome: "waiting";
      readonly summary: null;
      readonly error: null;
      readonly questionId?: string;
    }
  | { readonly outcome: "ran" | "quiet"; readonly summary: string | null; readonly error: null }
  | { readonly outcome: "failed"; readonly summary: null; readonly error: string }
);

/** How a run ended, whether or not its turn started. */
export type RoutineEnd = RoutineNotStarted | Exclude<RoutineTurnResult, { outcome: "waiting" }>;

/** How a run without a chat ended. It has no AI spend. */
export type PlainEnd = { readonly conversation: null } & (
  | {
      readonly outcome: "ran" | "quiet";
      readonly summary: string;
      readonly error: null;
      readonly costUsd: 0;
    }
  | { readonly outcome: "failed"; readonly error: string; readonly fatal: boolean }
);

/** Only a turn that started has a result still to come. */
type RoutineStart =
  RoutineNotStarted | RoutineHeld | { readonly conversation: string; readonly turn: RoutineTurn };

export interface RoutineRunOptions {
  readonly manual?: boolean | undefined;
  readonly requestId: string;
  readonly at: Date;
  readonly previousRun?: PreviousRoutineRun | undefined;
  readonly taskResult?: RoutineTaskOutput | undefined;
}

/** A turn that started, as the run that started it kept it. */
export interface StartedTurn extends Pick<RoutineRunOptions, "requestId" | "at"> {
  readonly conversation: string;
  readonly turn: RoutineTurn;
}

export interface RoutineRunner {
  readonly createConversation: (owner: string, title: string) => Promise<string>;
  readonly hasConversation: (owner: string, conversationId: string) => Promise<boolean>;
  /** Why chat is off now, so no routine starts, or undefined while it is on. */
  readonly off: () => Promise<string | undefined>;
  /** Starts the turn. The same request twice starts it once. */
  readonly start: (routine: StoredRoutine, options: RoutineRunOptions) => Promise<RoutineStart>;
  /** How a turn that started stands, or undefined while it goes on. */
  readonly look: (
    routine: StoredRoutine,
    started: StartedTurn,
  ) => Promise<RoutineTurnResult | undefined>;
  /**
   * Resolves once the turn going on in this conversation ends, or the next one there does. It can
   * be lost, as when the server stops, so nothing may count on it alone.
   */
  readonly turnEnds: (conversation: string) => Promise<void>;
  /** Posts a Dipper note into the routine's conversation (for example when Dipper pauses it). */
  readonly postNote?: (
    routine: StoredRoutine,
    note: { readonly at: Date; readonly requestId: string; readonly reason: string },
  ) => Promise<void>;
}

/** A check that a person asked for, and the run the kernel keeps of it. */
export interface CheckedNow extends CheckResult {
  readonly id?: string;
}

/** Runs one routine's check outside its schedule. The process that opens the passes has it. */
export interface CheckRunner {
  /** Runs the check now as the routine's owner. Resolves with "running" when one is going. */
  readonly checkNow: (routine: Checking, by: Caller) => Promise<CheckedNow | "running">;
}
