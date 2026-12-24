// What the dipper extension's tools, sections, and hooks need from the open agent.
import type { Context, Envelope, FeedbackStore } from "@dipper/core";
import { BACKGROUND_CONTEXT, type Context as PiContext } from "@earendil-works/chord/context";
import type { ConversationId, DocumentReader, Harness, HookApi } from "@earendil-works/pi-durable";
import type { TextContent } from "@earendil-works/pi-ai";
import type { CheckedFile } from "./attachments/csv-files.ts";
import type { CsvFile } from "./browser.ts";
import { questionSnapshot } from "./conversations/questions-state.ts";
import { InfoDoc } from "./conversations/docs.ts";
import { resumeQueued } from "./conversations/queued.ts";
import { startRunning, stopRunning } from "./conversations/running.ts";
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
  /** Whether it shows data to more people, so the person is asked each time. */
  readonly widens?: true;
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
  /** Whether the conversation's AI model reads images, which view.screenshot sends it. */
  readonly seesImages: (conversation: string | undefined) => Promise<boolean>;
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
   * Stops the run a hook of its own asks to stop, then answers what waits in its queue. It never
   * rejects. The run can't end while its hook waits for this, so the hook waits for the abort
   * signal instead.
   */
  readonly stopRun: (run: Stopping) => Promise<void>;
}

/** The run to stop, by the task that holds it, and whether it stops for a question it asked. */
type Stopping = Pick<HookApi, "conversationId" | "taskId"> & { readonly asked: boolean };

/** Throws the error on its own, as an uncaught error the host's process handler sees. */
export function throwLater(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

/**
 * Stops a run by its task alone, which leaves its queue be: aborting the conversation would take
 * back what the person sent while it worked. A failure goes to `report`, which by default throws
 * it on its own (throwLater).
 */
export function runStopper(
  harness: () => Harness,
  report: (error: unknown) => void = throwLater,
): Runtime["stopRun"] {
  return async ({ conversationId, taskId, asked }) => {
    const at = { harness: harness(), conversation: conversationId };
    const stop = `stop-${String(taskId)}`;
    // What waits for a reply waits through the stop, so it sees the run that follows.
    startRunning(at, stop);
    try {
      await harness().abortTask(taskId, BACKGROUND_CONTEXT);
      await harness().waitForTask(taskId, BACKGROUND_CONTEXT);
      await resumeQueued(harness(), conversationId, asked);
    } catch (error) {
      report(error);
    } finally {
      stopRunning(at, stop);
    }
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
  const as = { ...owner, origin: { conversation: String(api.conversationId) } };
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
  return runtime.backend.contextOf(info.owner, hosts, String(conversationId));
}
