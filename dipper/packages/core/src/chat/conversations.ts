// Port between core's conversation.* commands and @dipper/agent, so core stays Pi-free. One process
// owns a stack's conversations at a time, the web server, which hands its agent in here. Every call
// names the person, whose conversations alone it reaches.
import type {
  ApprovalMode,
  ConversationDetail,
  ConversationSummary,
  NewMessage,
  Speed,
  ThinkingOptions,
} from "./conversation-schema.ts";
import type { Static } from "typebox";
import type { ChatOffReason } from "../ai/schemas.ts";
import type { Approvals, ChatWork } from "./approvals.ts";
import type { ThinkingLevel } from "../ai/thinking.ts";

/** What a new conversation starts with. Left out, the workspace's defaults. */
export interface NewConversation {
  readonly title?: string | undefined;
  readonly speed?: Speed | undefined;
  readonly thinking?: ThinkingLevel | undefined;
  /** How the conversation settles a write that asks first. */
  readonly approval?: ApprovalMode | undefined;
}

/** An image of a conversation, as it is stored. */
export interface StoredImage {
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/** Why an answer wasn't accepted, such as "Already answered by maya@acme.com." */
export type AnswerOutcome =
  | { readonly ok: true }
  /** `closed` when the questions aren't open any more, as after an earlier answer. */
  | { readonly ok: false; readonly message: string; readonly closed?: true };

/**
 * What taking back a message did: `withdrawn` before the agent read it, `read` once it had, and
 * `missing` when the conversation holds no message sent with that ID.
 */
export type WithdrawOutcome = "withdrawn" | "read" | "missing";

/** How the agent's turn stands once a wait for it ends. */
export interface TurnState {
  readonly working: boolean;
  /** Why the turn ended without finishing, such as an AI model that failed. */
  readonly problem?: string;
}

/**
 * The calls the commands make. Each throws a CommandError for what the person can't have, such as
 * not_found for a conversation that isn't theirs.
 */
export interface Conversations {
  offReason(): ChatOffReason | undefined;
  readonly list: (email: string) => Promise<ConversationSummary[]>;
  /** The conversation with its history, or undefined when the person has none with this ID. */
  readonly get: (email: string, id: string) => Promise<ConversationDetail | undefined>;
  readonly create: (email: string, options?: NewConversation) => Promise<ConversationSummary>;
  /** Adds an inbox notice without starting an AI turn. Returns the private conversation ID. */
  readonly notice?: (
    email: string,
    options: {
      readonly conversation?: string | undefined;
      readonly title: string;
      readonly text: string;
      readonly requestId: string;
      /** A new private investigation must ask before every write. */
      readonly investigation?: true;
      /** A private reference to read on demand, without copying coworkers' words into chat. */
      readonly thread?: string;
      readonly message?: string;
    },
  ) => Promise<string>;
  /** Stores the message. The agent answers in the background. */
  readonly send: (
    email: string,
    id: string,
    message: Static<typeof NewMessage>,
    approvals?: Approvals,
  ) => Promise<void>;
  /**
   * Waits until the agent stops working on the conversation, a question opens, the time is up, or
   * the signal fires, whichever comes first.
   */
  readonly settled: (
    email: string,
    id: string,
    limit: { readonly ms: number; readonly signal?: AbortSignal | undefined },
  ) => Promise<TurnState>;
  /** `answers` is checked against the open questions, since it comes from a client. */
  readonly answer: (
    email: string,
    id: string,
    questionsId: string,
    answers: unknown,
    /** What keeps an answer about a write. Left out, the chat's own process does. */
    approvals?: Approvals,
  ) => Promise<AnswerOutcome>;
  /** What the kernel has the chat do of a write that the person allowed. */
  readonly work?: ChatWork | undefined;
  /** Takes back a message the agent hasn't read yet, by the ID it was sent with. */
  readonly withdraw: (email: string, id: string, requestId: string) => Promise<WithdrawOutcome>;
  /** Stops the agent's current run, and takes back the messages it hasn't read. */
  readonly abort: (email: string, id: string) => Promise<void>;
  /** Marks the replies as read. False when the person has none with this ID. */
  readonly read: (email: string, id: string) => Promise<boolean>;
  /** Deletes the conversation. False when the person has none with this ID. */
  readonly remove: (email: string, id: string) => Promise<boolean>;
  readonly setSpeed: (email: string, id: string, speed: Speed) => Promise<void>;
  readonly setThinking: (email: string, id: string, thinking: ThinkingLevel) => Promise<void>;
  readonly setApproval: (email: string, id: string, mode: ApprovalMode) => Promise<void>;
  /** An image by its reference in the history, or undefined when the conversation has none. */
  readonly image: (email: string, id: string, ref: string) => Promise<StoredImage | undefined>;
  /** The speeds the person can choose for a new conversation, slowest first. Empty for no choice. */
  readonly speeds: (email: string) => Promise<readonly Speed[]>;
  /** The default thinking level and choices, or undefined when there is none. */
  readonly thinking: () => ThinkingOptions | undefined;
  /** The approval modes a person can choose, with the one a new conversation starts in. */
  readonly approvals: () => { readonly default: ApprovalMode; readonly modes: ApprovalMode[] };
  /** Whether the AI model reads images. */
  readonly seesImages: () => boolean;
}
