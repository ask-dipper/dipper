// What the dipper extension's tools, sections, and hooks need from the open agent.
import type { Context, Envelope, FeedbackStore } from "@dipper/core";
import { BACKGROUND_CONTEXT, type Context as PiContext } from "@earendil-works/chord/context";
import type { ConversationId, DocumentReader, Harness } from "@earendil-works/pi-durable";
import type { TextContent } from "@earendil-works/pi-ai";
import type { CheckedFile } from "./attachments/csv-files.ts";
import type { CsvFile } from "./browser.ts";
import { questionSnapshot } from "./conversations/questions-state.ts";
import { InfoDoc } from "./conversations/docs.ts";
import type { Judge } from "./hooks/judge.ts";
import type { CommandRun } from "./types.ts";

/** What the report_gap tool needs: where gaps are kept, and the time. */
export interface GapReports {
  readonly feedback: Pick<FeedbackStore, "reportGap">;
  readonly now: () => Date;
}

/** What the person sees of the thing a write is about: its title, and what it changes or deletes. */
export interface WritePreview {
  readonly title: string | undefined;
  readonly summary: string | undefined;
  readonly sheets?: ReadonlyMap<string, string>;
  /** Why the connected Dagster won't let it happen, so nobody is asked to allow it. */
  readonly refusal?: string;
  /** For a call to an MCP server, where it goes and as whom, in full. */
  readonly server?: string;
}

/** What happens before an mcp.call: it runs as it is, asks the person, or is sent back. */
export type McpCallFirst = "run" | "ask" | { readonly block: string };

export interface PromptContent {
  readonly brand: () => Promise<string | undefined>;
  readonly skills: () => Promise<string | undefined>;
  /** The workspace's MCP servers. Left out where the chat can't use them. */
  readonly mcpServers?: () => Promise<string | undefined>;
}

/** Only these fields can change between looking up the owner and running a command. */
export type CallContext = Pick<
  Context,
  "origin" | "signal" | "chartResult" | "onCodeAsks" | "onScriptCall" | "confirmed"
>;

/** The fields shared by both chats. Command and prompt readers are bound to this person. */
export type AgentContext = Pick<Context, "person" | "timezone" | "surface" | "routines"> &
  CallContext & {
    readonly weekStart?: Context["weekStart"];
    readonly web?: Context["web"] | true;
    /** A signed-in workspace only returns notes the person asks for explicitly. */
    readonly notes?: "automatic" | "explicit";
    /** What happens to an mcp.call first. Left out, each asks (concept/mcp-servers.md). */
    readonly addressMessage?: (input: unknown) => Promise<unknown>;
    readonly maySendUnasked?: (input: unknown, origin: Context["origin"]) => Promise<boolean>;
    readonly mcpCallFirst?: (input: unknown) => Promise<McpCallFirst>;
    readonly writeRefusal?: (name: string, input: unknown) => string | undefined;
    readonly run: (
      name: string,
      input: unknown,
      call: CallContext,
      answered: boolean,
    ) => Promise<Envelope>;
    readonly prompt: () => PromptContent;
    readonly preview: (
      name: string,
      input: unknown,
      detail?: "full" | "names",
    ) => Promise<WritePreview>;
  };

/** One chat backend per harness. Only a hosted chat can run background work in a client repo. */
export interface ChatBackend {
  readonly rules: { readonly name: string; readonly text: string };
  readonly contextOf: (
    email: string,
    hosts?: () => Promise<readonly string[]>,
    conversation?: string,
  ) => Promise<AgentContext>;
  readonly keepFiles: (
    email: string,
    conversation: string,
    checked: readonly CheckedFile[],
    originals: readonly CsvFile[],
  ) => Promise<TextContent[]>;
  readonly skill: (email: string, name: string, hasText: boolean) => Promise<string | undefined>;
  readonly follow?: (email: string) => Promise<Context>;
  readonly routineContext?: (email: string) => Promise<Context>;
  readonly offerGapTool: boolean;
  /** The approved wording must match the workspace copy after contact masking. */
  readonly matchesPreview?: (shown: string, current: string) => boolean;
}

export interface Runtime {
  readonly backend: ChatBackend;
  readonly experimentInstructions?: string | undefined;
  /** The open Harness. Throws before it opens. */
  readonly harness: () => Harness;
  /** Whether the AI model reads images, which view.screenshot sends it. */
  readonly seesImages: boolean;
  /** Where the agent reports what the Cube model lacks. Left out, it has no tool to report with. */
  readonly gaps?: GapReports;
  /** Told of each command the agent ran, with its result, as the evals ask. Left out, nothing is. */
  readonly onCommand?: ((run: CommandRun) => void) | undefined;
  /**
   * Says whether the person's own message asked for a write, so it runs without asking. Left out,
   * the agent asks before every write (concept/commands.md).
   */
  readonly judge?: Judge | undefined;
  /**
   * Moves the conversation off a model that can no longer answer, so a run under way when an admin
   * removed its provider goes on with the regular one.
   */
  readonly keepModel?: (conversationId: ConversationId) => Promise<void>;
  /**
   * Aborts the conversation's run without waiting, since a hook of the run itself asks: the run
   * can't end while its hook waits for it.
   */
  readonly stopRun: (conversationId: ConversationId) => void;
}

/** Throws the error on its own, as an uncaught error the host's process handler sees. */
export function throwLater(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

/**
 * Stops a conversation's run without waiting for it. A failure goes to `report`, which by default
 * throws it on its own (throwLater).
 */
export function runStopper(
  harness: () => Harness,
  report: (error: unknown) => void = throwLater,
): (conversationId: ConversationId) => void {
  return (conversationId) => {
    const stop = async (): Promise<void> => {
      const conversation = await harness().conversation(conversationId, BACKGROUND_CONTEXT);
      await conversation?.abort(BACKGROUND_CONTEXT);
    };
    stop().catch(report);
  };
}

/**
 * The context a tool call runs its command in: the owner's, with the conversation the call came
 * from, and the call's abort signal, so stopping a run stops its commands too, such as a Cube
 * query.
 */
export async function callContext(
  runtime: Runtime,
  api: DocumentReader & { readonly conversationId: ConversationId },
  context: PiContext,
): Promise<AgentContext> {
  const owner = await ownerContext(runtime, api, api.conversationId, context, async () => {
    const questions = await questionSnapshot(api, api.conversationId, context);
    return questions?.hosts ?? [];
  });
  const as = owner;
  const signal = context.abortSignal;
  return {
    ...as,
    ...(signal === undefined ? {} : { signal }),
  };
}

/** The conversation owner's command context. Throws for a conversation Dipper didn't make. */
export async function ownerContext(
  runtime: Runtime,
  read: DocumentReader,
  conversationId: ConversationId,
  context: PiContext,
  hosts?: () => Promise<readonly string[]>,
): Promise<AgentContext> {
  const info = await read.snapshot(InfoDoc, conversationId, context);
  if (info === undefined || info.owner === "") {
    throw new Error("This conversation has no owner.");
  }
  const conversation = String(conversationId);
  const as = await runtime.backend.contextOf(info.owner, hosts, conversation);
  const source = info.routine
    ? { routine: info.routine.id, fromMessage: info.routine.fromMessage }
    : {};
  return {
    ...as,
    origin: { conversation, ...source, ...(info.investigation ? { fromMessage: true } : {}) },
  };
}
