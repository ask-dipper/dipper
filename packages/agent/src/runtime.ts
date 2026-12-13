// What the dipper extension's tools, sections, and hooks need from the open agent.
import type { Context, Decider, FeedbackStore } from "@dipper/core";
import { BACKGROUND_CONTEXT, type Context as PiContext } from "@earendil-works/chord/context";
import type { ConversationId, DocumentReader, Harness } from "@earendil-works/pi-durable";
import { remoteContext, type AgentContext } from "./support/context.ts";
import type { Workspace } from "./support/commands.ts";
import { questionSnapshot } from "./conversations/questions-state.ts";
import { InfoDoc } from "./conversations/docs.ts";
import type { Judge } from "./hooks/judge.ts";
import type { CommandRun } from "./types.ts";

/** What the report_gap tool needs: where gaps are kept, and the time. */
export interface GapReports {
  readonly feedback: Pick<FeedbackStore, "reportGap">;
  readonly now: () => Date;
}

export interface Runtime {
  readonly workspace?: Workspace | undefined;
  readonly experimentInstructions?: string | undefined;
  /** Optional ranking for a person's first request, separate from the write judge. */
  readonly discovery?: Decider | undefined;
  /** The context a command runs in for this person, from the in-app agent's surface. */
  readonly contextOf: (email: string) => Promise<Context>;
  /** The open Harness. Throws before it opens. */
  readonly harness: () => Harness;
  /** Whether the AI model reads images, which view.screenshot sends it. */
  readonly seesImages: boolean;
  /** The turns a run may take before Dipper stops it. */
  readonly maxTurns: number;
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
  const owner = await ownerContext(runtime, api, api.conversationId, context);
  const as = { ...owner, origin: { conversation: String(api.conversationId) } };
  if ("workspace" in as) {
    const questions = await questionSnapshot(api, api.conversationId, context);
    return {
      ...as,
      hosts: questions?.hosts ?? [],
      ...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
    };
  }
  const signal = context.abortSignal;
  return signal === undefined ? as : { ...as, signal };
}

/** The conversation owner's command context. Throws for a conversation Dipper didn't make. */
export async function ownerContext(
  runtime: Runtime,
  read: DocumentReader,
  conversationId: ConversationId,
  context: PiContext,
): Promise<AgentContext> {
  const info = await read.snapshot(InfoDoc, conversationId, context);
  if (info === undefined || info.owner === "") {
    throw new Error("This conversation has no owner.");
  }
  return chatContext(runtime, info.owner);
}

export async function chatContext(runtime: Runtime, email: string): Promise<AgentContext> {
  return runtime.workspace === undefined
    ? runtime.contextOf(email)
    : remoteContext(runtime.workspace, email);
}
