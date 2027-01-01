// What the dipper extension's tools, sections, and hooks need from the open agent.
import { CommandError, sharedChatProblem } from "@dipper/core";
import type {
  Asked,
  Context,
  Envelope,
  Fluency,
  Guidance,
  Proposed,
  StartedFunction,
  Remembered,
} from "@dipper/core";
import { BACKGROUND_CONTEXT, type Context as PiContext } from "@earendil-works/chord/context";
import type { ConversationId, DocumentReader, Harness } from "@earendil-works/pi-durable";
import type { TextContent } from "@earendil-works/pi-ai";
import type { CheckedFile } from "./attachments/csv-files.ts";
import { startedByRoutine, turnOrigin } from "./conversations/activity.ts";
import { mayWrite, type Workspace } from "./conversations/access.ts";
import { InfoDoc } from "./conversations/docs.ts";
import { newestFirst } from "./content/transcript.ts";
import { senderIn } from "./conversations/sender.ts";
import type { Judge } from "./hooks/judge.ts";
import type { CommandRun } from "./types.ts";

/** What the person sees of the thing a write is about: its title, and what it changes or deletes. */
export interface WritePreview {
  readonly title: string | undefined;
  readonly summary: string | undefined;
  /** How it works, such as a metric's SQL, for the question's Details. */
  readonly details?: string | undefined;
  /** All a publish changes, when the summary doesn't say it all. Null when Dipper can't describe it. */
  readonly described?: string | null;
  /** Someone else last changed a draft Dipper can't fully describe, so the person is asked. */
  readonly othersEdit?: boolean;
  /** The person is asked in Auto too, as when every chat includes what the call changes. */
  readonly asks?: true;
  readonly sheets?: ReadonlyMap<string, string>;
  /** Why the connected Dagster won't let it happen, so nobody is asked to allow it. */
  readonly refusal?: string;
  /** For a call to an MCP server, where it goes and as whom, in full. */
  readonly server?: string;
  /** For a function that changes other tools, which ones, and whether its list stops early. */
  readonly changes?: Partial<Pick<Proposed, "passes" | "tools" | "waits">>;
  /** The run that works out what to ask about, when the refusal is that it goes on. */
  readonly started?: StartedFunction;
  readonly retryNote?: boolean;
  readonly noteEvidence?: string;
}

/** What happens before an mcp.call: it runs as it is, asks the person, or is sent back. */
export type McpCallFirst = "run" | "ask" | { readonly block: string };

export interface PromptContent {
  /** The notes the person always gets. A shared chat gets only what everyone may read. */
  readonly company: (shared: boolean) => Promise<string | undefined>;
  readonly skills: () => Promise<string | undefined>;
  /** The workspace's MCP servers. */
  readonly mcpServers: () => Promise<string | undefined>;
  /** How technical the words are with the person (agents.ts in @dipper/wording). */
  readonly fluency: () => Promise<Fluency>;
  /** What Dipper remembers about the person, or undefined where it can't. */
  readonly remembered: () => Promise<Remembered | undefined>;
}

/** Only these fields can change between looking up the owner and running a command. */
type CallContext = Pick<
  Context,
  | "activity"
  | "operationId"
  | "partOf"
  | "origin"
  | "signal"
  | "chartResult"
  | "onCodeAsks"
  | "onScriptCall"
  | "approvedBy"
  | "approvedEvidence"
  | "confirmed"
  | "lastingYes"
>;

/** What the agent uses of a person's context. Its command and prompt readers are bound to them. */
export type AgentContext = Pick<
  Context,
  "person" | "timezone" | "surface" | "routines" | "weekStart" | "web"
> &
  CallContext & {
    /** What happens to an mcp.call first. Left out, each asks (concept/mcp-servers.md). */
    readonly addressRequest?: (input: unknown) => Promise<unknown>;
    /** Whether the person lets this function.apply run unasked. Left out, each asks. */
    readonly runsAllowed?: (input: unknown) => Promise<boolean>;
    readonly mcpCallFirst?: (input: unknown) => Promise<McpCallFirst>;
    readonly run: (
      name: string,
      input: unknown,
      call: CallContext,
      answered: boolean,
    ) => Promise<Envelope>;
    readonly prompt: () => PromptContent;
    /** What people saved for changing the app, or for making one when none is named. */
    readonly guidance: (
      app: string | undefined,
      unattended: boolean,
    ) => Promise<Guidance | undefined>;
    /** A fast AI model's summary of a question. Left out, there is no model to write one. */
    readonly explain?: (asked: Asked) => Promise<string | undefined>;
    readonly preview: (
      name: string,
      input: unknown,
      detail?: "full" | "names",
      /** Ends a preview that takes long, once the person stops the run. */
      signal?: AbortSignal,
    ) => Promise<WritePreview>;
  };

/** What the agent reads and runs in the client repo, as the person it answers (hosted.ts). */
export interface ChatBackend {
  readonly contextOf: (email: string, conversation?: string) => Promise<AgentContext>;
  readonly keepFiles: (
    email: string,
    conversation: string,
    files: readonly CheckedFile[],
  ) => Promise<TextContent[]>;
  readonly skill: (email: string, name: string, hasText: boolean) => Promise<string | undefined>;
  /** The person's whole context, for following their runs and running their routines. */
  readonly personContext: (email: string) => Promise<Context>;
}

export interface Runtime {
  readonly workspace: Workspace;
  readonly backend: ChatBackend;
  readonly experimentInstructions?: string | undefined;
  /** The open Harness. Throws before it opens. */
  readonly harness: () => Harness;
  /** Whether the AI model reads images, which view.screenshot sends it. */
  readonly seesImages: boolean;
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
  /** Tells the host of a failure to log, unless closing caused it. */
  readonly report: (error: unknown) => void;
  /** Starts work that nothing waits for. A failure goes to `report`. */
  readonly inBackground: (work: () => Promise<void>) => void;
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
 * The context a tool call runs its command in: the turn's sender's, with the conversation the call
 * came from, and the call's abort signal, so stopping a run stops its commands too, such as a Cube
 * query.
 */
export async function callContext(
  runtime: Runtime,
  api: DocumentReader & { readonly conversationId: ConversationId },
  context: PiContext,
): Promise<AgentContext> {
  const as = await senderContext(runtime, api, api.conversationId, context);
  const signal = context.abortSignal;
  return {
    ...as,
    activity: await turnOrigin(runtime.harness(), api.conversationId, context),
    ...(signal === undefined ? {} : { signal }),
  };
}

/**
 * The command context of whoever sent the turn the conversation is on (conversations/sender.ts).
 * Throws for a conversation Dipper didn't make.
 */
export async function senderContext(
  runtime: Runtime,
  read: DocumentReader,
  conversationId: ConversationId,
  context: PiContext,
): Promise<AgentContext> {
  const person = await turnSender(runtime, read, conversationId, context);
  const as = await personIn(runtime, read, { conversationId, person }, context);
  return as.origin !== undefined && (await isUnattended(runtime, read, conversationId, context))
    ? { ...as, origin: { ...as.origin, unattended: true } }
    : as;
}

/**
 * Whether Dipper started the turn the conversation is on, so it only reads (concept/routines.md).
 * Only for what the AI model does: a change a person allowed runs as theirs (personIn).
 */
export async function isUnattended(
  runtime: Pick<Runtime, "harness">,
  read: DocumentReader,
  conversationId: ConversationId,
  context: PiContext,
): Promise<boolean> {
  const conversation = await runtime.harness().conversation(conversationId, context);
  const started = conversation && (await startedByRoutine(conversation));
  // A routine's chat with no message left to tell by is taken for the routine's.
  return started ?? (await infoOf(read, conversationId, context)).routine !== undefined;
}

/** Who sent the turn the conversation is on, as personKey has them. */
export async function turnSender(
  runtime: Pick<Runtime, "harness">,
  read: DocumentReader,
  conversationId: ConversationId,
  context: PiContext,
): Promise<string> {
  const { owner } = await infoOf(read, conversationId, context);
  const conversation = await runtime.harness().conversation(conversationId, context);
  return conversation === undefined ? owner : senderIn(newestFirst(conversation), owner);
}

async function infoOf(read: DocumentReader, id: ConversationId, context: PiContext) {
  const info = await read.snapshot(InfoDoc, id, context);
  if (info === undefined || info.owner === "") {
    throw new Error("This conversation has no owner.");
  }
  return info;
}

/** One person's command context in the conversation, as for a change they allowed there. */
export async function personIn(
  runtime: Runtime,
  read: DocumentReader,
  { conversationId, person }: { readonly conversationId: ConversationId; readonly person: string },
  context: PiContext,
): Promise<AgentContext> {
  const info = await infoOf(read, conversationId, context);
  // Someone who lost the chat meanwhile runs nothing more in it, whatever was under way.
  if (!(await mayWrite(runtime.workspace, info, person))) {
    throw new CommandError("forbidden", `${person} can no longer write in this chat.`);
  }
  const conversation = String(conversationId);
  const as = await runtime.backend.contextOf(person, conversation);
  const source = info.routine
    ? { routine: info.routine.id, fromMessage: info.routine.fromMessage }
    : {};
  return {
    ...as,
    // The preview reads as this person, outside the command's execution context.
    preview: async (name, input, detail, signal) => {
      const refusal =
        info.shared === true ? sharedChatProblem(name, as.person.routine !== undefined) : undefined;
      return refusal !== undefined
        ? { title: undefined, summary: undefined, refusal }
        : as.preview(name, input, detail, signal);
    },
    origin: {
      conversation,
      ...source,
      ...(info.shared === true && { shared: true as const }),
      ...(info.investigation ? { fromMessage: true } : {}),
    },
  };
}
