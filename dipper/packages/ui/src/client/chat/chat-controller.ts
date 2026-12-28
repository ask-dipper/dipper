import type { Coworker } from "@dipper/core/browser";
import type { Answer, ApprovalMode, ConversationSummary } from "@dipper/agent/browser";
import type { RoutineTransferInput, RoutineView } from "@dipper/core/browser";
import type { Message } from "../page-chat.ts";
import type { ChatView } from "./view.ts";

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
  readonly pause: (id: string) => void;
  readonly resume: (id: string) => void;
  readonly runNow: (id: string) => void;
  readonly remove: (id: string) => void;
  readonly revokeGrant: (id: string, grantId: string) => void;
  /** Hands it to the workspace and opens its new chat, or changes the access of one it has. */
  readonly transfer: (transfer: RoutineTransferInput) => Promise<void>;
  /** Makes the workspace's routine the person's own, and opens its new chat. */
  readonly take: (id: string) => Promise<void>;
  /** Lends the workspace's routine the person's sign-in to an MCP server, or takes it back. */
  readonly lend: (id: string, server: string, lend: boolean) => Promise<void>;
}

type Send = (message: Message) => void;

export interface ChatController {
  readonly conversations: readonly ConversationSummary[];
  /** Loads the conversations again. */
  readonly refresh: () => void;
  /** Reads the open conversation and the conversations again, as when a run Dipper waits on ends. */
  readonly readAgain: () => void;
  /** The open conversation. None for a new chat that has no message yet. */
  readonly current: string | undefined;
  readonly view: ChatView;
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
  /** Reads a conversation ahead, as the person points at it, so it opens at once. */
  readonly readAhead: (id: string) => void;
  readonly startNew: () => void;
  readonly remove: (id: string) => Promise<void>;
  /** Whether the workspace lets people share chats. */
  readonly sharingOn: boolean;
  /** The people of the workspace, to invite them. */
  readonly people: () => Promise<readonly Coworker[]>;
  readonly invite: (id: string, people: readonly string[]) => Promise<void>;
  readonly removePerson: (id: string, person: string) => Promise<void>;
  readonly leave: (id: string) => Promise<void>;
}

export const settingDisabled = (chat: ChatController): boolean => chat.approval?.disabled === true;
