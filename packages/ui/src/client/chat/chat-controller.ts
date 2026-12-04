import type { ListFailure } from "../page-chat.ts";
import type { Message } from "./chat-api.ts";
import type { ChatView } from "./state.ts";
import type { FastControl } from "./use-fast.ts";
import type { RoutineController } from "./use-routines.ts";
import type { ThinkingControl } from "./use-thinking.ts";
import type { Answer, ConversationSummary } from "@dipper/agent/browser";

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
  readonly fast?: FastControl | undefined;
  readonly thinking?: ThinkingControl | undefined;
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
