import type {
  Answer,
  ApprovalMode,
  ChatStatus,
  ConversationSummary,
  Speed,
  ThinkingLevel,
} from "@dipper/agent/browser";
import type { RoutineView } from "@dipper/core/browser";
import type { ListFailure } from "../page-chat.ts";
import type { Message } from "./chat-api.ts";
import type { ChatView } from "./state.ts";

export interface SpeedControl {
  readonly speed: Speed;
  /** The speeds the conversation's AI model offers, slowest first. */
  readonly speeds: readonly Speed[];
  readonly disabled: boolean;
  /** Moves to the next speed, and from the fastest back to the slowest. */
  readonly cycle: () => void;
}

export interface ModelControl {
  readonly id: string;
  readonly choices: NonNullable<ChatStatus["models"]>;
  readonly disabled: boolean;
  readonly select: (id: string) => void;
}

export interface ThinkingControl {
  readonly level: ThinkingLevel;
  readonly levels: readonly ThinkingLevel[];
  readonly disabled: boolean;
  readonly select: (level: ThinkingLevel) => void;
}

/** How the conversation's writes are approved (concept/commands.md). */
export interface ApprovalControl {
  readonly mode: ApprovalMode;
  /** The modes the workspace offers, most careful first. */
  readonly modes: readonly ApprovalMode[];
  readonly disabled: boolean;
  readonly select: (mode: ApprovalMode) => void;
}

export interface RoutineBusy {
  readonly id: string;
  readonly action: "pause" | "resume" | "run" | "remove" | "revoke";
  readonly grantId?: string | undefined;
}

export interface RoutineController {
  /** Active and paused recurring routines keyed by their dedicated conversation ID. */
  readonly byConversation: ReadonlyMap<string, RoutineView>;
  /** The recurring routine owning the open conversation, if any. */
  readonly current: RoutineView | undefined;
  /** Active one-off follow-up routines targeting the open conversation, soonest first. */
  readonly pendingFollowUps: readonly RoutineView[];
  readonly busy: RoutineBusy | undefined;
  readonly error: string | undefined;
  readonly refresh: () => void;
  readonly pause: (id: string) => void;
  readonly resume: (id: string) => void;
  readonly runNow: (id: string) => void;
  readonly remove: (id: string) => void;
  readonly revokeGrant: (id: string, grantId: string) => void;
}

type Send = (message: Message) => void;

export interface ChatController {
  readonly conversations: readonly ConversationSummary[];
  /** Whether the conversations have loaded, so an empty list means there are none. */
  readonly listed: boolean;
  /** Why the conversations didn't load, and a way to load them again. */
  readonly listFailure: ListFailure | undefined;
  /** Loads the conversations again. */
  readonly refresh: () => void;
  /** Reads the open conversation and the conversations again, as when a run Dipper waits on ends. */
  readonly readAgain: () => void;
  /** The open conversation. None for a new chat that has no message yet. */
  readonly current: string | undefined;
  readonly view: ChatView;
  readonly speed?: SpeedControl | undefined;
  readonly model?: ModelControl | undefined;
  readonly thinking?: ThinkingControl | undefined;
  readonly approval?: ApprovalControl | undefined;
  readonly routines?: RoutineController | undefined;
  /** Sends a message. */
  readonly send: Send;
  /** Resolves once the questions are answered, by this answer or one before it. */
  readonly answer: (questionsId: string, answers: readonly Answer[]) => Promise<void>;
  readonly stop: () => void;
  /** Takes back a message sent while the agent works, until the agent reads it. */
  readonly withdraw: (requestId: string) => void;
  /**
   * Sends the person's last message again. None when they answered questions after it: the
   * agent already has those answers, and the message before them isn't what failed.
   */
  readonly retry: (() => void) | undefined;
  readonly select: (id: string) => void;
  readonly startNew: () => void;
  readonly remove: (id: string) => Promise<void>;
}
