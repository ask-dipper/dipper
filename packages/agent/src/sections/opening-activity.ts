import type { Context } from "@earendil-works/chord/context";
import { section, type PromptInput, type PromptSection } from "@earendil-works/pi-durable";
import type { DiscoveryActivity } from "../browser.ts";
import { messageDataOf } from "../conversations/message-entry.ts";
import { QuestionsDoc } from "../conversations/docs.ts";
import type { Runtime } from "../runtime.ts";
import type { Discovery } from "./discovery.ts";

// Project the result after permission checks and prompt limits. No scores, request
// text, rejected commands, schemas or provider diagnostics belong in the chat.
export function discoveryActivity({ status, picks }: Discovery): DiscoveryActivity | undefined {
  if (status === "skipped") {
    return undefined;
  }
  if (status !== "ok") {
    return { status: status === "timeout" ? "timeout" : "unavailable" };
  }
  const commands = picks.filter((pick) => pick.preloaded).map((pick) => pick.name);
  return commands.length > 0
    ? { status: "preloaded", commands }
    : { status: picks.length > 0 ? "ranked" : "empty" };
}

// After a compaction the base sections can be new again. Only a lone first message
// qualifies, and only its stored typed text, never the expanded prompt or attachments.
async function openingText(
  runtime: Runtime,
  input: PromptInput,
  context: Context,
): Promise<string> {
  const conversation = await runtime.harness().conversation(input.conversationId, context);
  const page = await conversation?.entries({ order: "ascending" }, 2, undefined, context);
  const first = page?.items[0];
  if (!first || page.items.length !== 1) {
    return "";
  }
  return messageDataOf(first)?.typed ?? "";
}

type Lookup = (
  ask: string,
  input: PromptInput,
  context: Context,
) => Promise<{ instructions: string; report: Discovery }>;

/** Both local and workspace chat report exactly the hints returned to Pi. */
export function openingCommands(runtime: Runtime, lookup: Lookup): PromptSection {
  return section("opening-commands", async (input, context) => {
    if (input.shown["rules"] !== undefined) {
      return undefined;
    }
    const typed = await openingText(runtime, input, context);
    if (typed === "") {
      return undefined;
    }
    const { instructions, report } = await lookup(typed, input, context);
    const activity = discoveryActivity(report);
    if (activity !== undefined) {
      await runtime.harness().commit(async (tx) => {
        const doc = await tx.doc(QuestionsDoc, input.conversationId);
        doc.discovery ??= activity;
      }, context);
    }
    return instructions || undefined;
  });
}
