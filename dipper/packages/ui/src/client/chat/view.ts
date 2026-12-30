// What the chat shows of one conversation. state.ts and shared-state.ts change it.
import type {
  AnsweredSet,
  ApprovalMode,
  FollowedRun,
  HistoryItem,
  McpToolUsed,
  OpenQuestions,
  ToolDisplay,
} from "@dipper/agent/browser";
import type { Sharing } from "@dipper/core/browser";
import type { Message } from "../page-chat.ts";

/**
 * A piece of the run in progress: text the agent is writing, a command it runs, or a message the
 * person wrote while it worked, where the agent read it.
 */
export type Segment =
  | { readonly kind: "text"; readonly text: string; readonly entryId?: string }
  | ({ readonly kind: "person" } & Submitted)
  /** Dipper's own line, such as when a run the agent started ended. It is saved once it shows. */
  | { readonly kind: "dipper"; readonly text: string }
  /** What someone else in a shared chat wrote or answered. */
  | { readonly kind: "item"; readonly item: HistoryItem }
  | (Readonly<ToolDisplay> & {
      readonly kind: "tool";
      readonly callId: string;
      readonly tool: string;
      readonly state: "running" | "ok" | "failed";
      /** Set when Dipper let this write run without asking: what the chat says of it. */
      readonly unasked?: string;
      /** The MCP server's tool it calls. */
      readonly mcp?: McpToolUsed;
      /** Set while Dipper may try out what a routine's function would change, before it asks. */
      readonly tries?: true;
    });

/** A message in the browser, with the ID used to send it and find it in saved history. */
export interface Submitted {
  readonly message: Message;
  readonly requestId: string;
}

export interface ChatView {
  /** The conversation shown. None for a new chat that has no message yet. */
  readonly conversation?: string | undefined;
  /** Whether the conversation is opening, with nothing of it to show yet. */
  readonly opening?: boolean | undefined;
  /** How the conversation's writes are approved, and the modes it can have. */
  readonly approval?: ApprovalMode | undefined;
  readonly approvals?: readonly ApprovalMode[] | undefined;
  /** Who is in the chat and who waits, once it was shared (concept/chat.md#shared-chats). */
  readonly sharing?: Sharing | undefined;
  /** Whose turn Dipper is on in a shared chat, or was last. */
  readonly turn?: string | undefined;
  /** Set once the person lost the chat, such as when its owner removed them. */
  readonly closed?: boolean | undefined;
  readonly history: readonly HistoryItem[];
  /** The runs Dipper waits on for this conversation (concept/chat.md#a-followed-run). */
  readonly following?: readonly FollowedRun[] | undefined;
  readonly questions: readonly OpenQuestions[];
  /** Questions the person just answered, shown until the history holds them. */
  readonly settled: readonly AnsweredSet[];
  /** The run in progress, oldest piece first. */
  readonly live: readonly Segment[];
  /** Writes known to have run without asking before their step showed, by call. */
  readonly unaskedEarly?: Readonly<Record<string, string>> | undefined;
  /** The person's message, shown until the history holds it. */
  readonly sent?: Submitted | undefined;
  /** The messages sent while the agent works that it hasn't read yet, oldest first. */
  readonly waiting: readonly Submitted[];
  /** A message sent while the agent worked whose send failed, which Try again sends again. */
  readonly unsent?: Message | undefined;
  readonly running: boolean;
  /** The first message is still waiting for its conversation or stream. */
  readonly starting?: boolean | undefined;
  /** The current request has asked the person for a decision. */
  readonly asked?: boolean | undefined;
  /** Why the last run, message, or chat action failed. */
  readonly problem?: string | undefined;
  /** Whether sending the last message again addresses the problem. */
  readonly canResend?: boolean | undefined;
  /** Progress message while the agent retries the model call. */
  readonly retrying?: string | undefined;
  /** Why the agent stopped before it finished. */
  readonly stopped?: "turn_limit" | undefined;
}
