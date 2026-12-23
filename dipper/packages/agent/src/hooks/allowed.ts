// Runs a write or external command once the person allowed it (concept/commands.md). Dipper runs
// the call it kept with its question, as the conversation's owner, so what runs is exactly what
// the person saw: the AI model doesn't send the call again, and can't change it on the way.
import { unreadVersion, type Envelope } from "@dipper/core";
import { WorkbookCreated } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { CommandCall } from "../conversations/docs.ts";
import { ownerContext, type AgentContext, type Runtime } from "../runtime.ts";
import { textBlocks } from "../content/blocks.ts";
import { startCreatedTestRun } from "../routines/routine-grants.ts";
import { ranCommand } from "../command-runtime/run.ts";
import { labeledText } from "../command-runtime/result-label.ts";
import type { Ran, RunAllowed } from "../conversations/write-answer.ts";

function matchesFeedback(call: CommandCall, summary: string | undefined): boolean {
  return call.feedback !== undefined && call.feedback === summary;
}

/** Why the call can't run any more: what it goes to isn't what the person saw as they allowed it. */
async function changedSince(
  as: AgentContext,
  call: CommandCall,
  input: unknown,
): Promise<string | undefined> {
  if (call.command === "feedback.file") {
    const { summary } = await as.preview(call.command, input);
    return matchesFeedback(call, summary)
      ? undefined
      : "Feedback details changed. Ask again for approval before sending.";
  }
  return undefined;
}

/**
 * Runs the call as the conversation's owner, from that conversation, through the registry, so role
 * checks and usage events apply as when the AI model runs a command.
 */
async function ran(
  runtime: Runtime,
  conversationId: ConversationId,
  call: CommandCall,
  options?: { readonly testRun?: boolean | undefined },
): Promise<Ran> {
  const input: unknown = JSON.parse(call.input);
  // Questions kept before a publish or a discard required a version can still be open.
  const missingVersion = unreadVersion(call.command, input);
  if (missingVersion !== undefined) {
    return { ok: false, result: labeledText(call.command, `invalid_input: ${missingVersion}`) };
  }
  const owner = await ownerContext(runtime, runtime.harness(), conversationId, BACKGROUND_CONTEXT);
  const changed = await changedSince(owner, call, input);
  if (changed !== undefined) {
    return { ok: false, result: labeledText(call.command, changed) };
  }
  const as = {
    ...owner,
    origin: { conversation: String(conversationId) },
    // mcp.call sends nothing when the server isn't what the person saw any more.
    ...(call.server === undefined ? {} : { confirmed: call.server }),
  };
  const allowed = { name: call.command, input, as, answered: true };
  const { envelope, result } = await ranCommand(runtime, allowed);
  const text = textBlocks(result.output ?? []).join("\n");
  const testRun =
    options?.testRun === true && call.command === "routine.create" && envelope.ok
      ? await startCreatedTestRun(as, envelope.result)
      : undefined;
  return {
    ...openedPage(call.command, envelope),
    ok: envelope.ok,
    result: labeledText(call.command, text),
    ...(testRun === undefined
      ? {}
      : { openedConversation: testRun.conversation, testRunNote: testRun.note }),
  };
}

/** An approved write finishes outside the model's tool event stream. Keep only the page to open. */
function openedPage(command: string, envelope: Envelope): Pick<Ran, "openedApp"> {
  if (
    command !== "app.workbook.create" ||
    !envelope.ok ||
    !Value.Check(WorkbookCreated, envelope.result)
  ) {
    return {};
  }
  const { app, title, path } = envelope.result;
  return { openedApp: { app, title, path } };
}

const INTERRUPTED =
  "internal: Dipper couldn't finish running it, so it may or may not have taken effect. Check what it changed before you ask to run it again.";

/**
 * What runs allowed calls. A call that breaks instead of answering is reported, and the AI model
 * is told it may have taken effect, since a write is never run a second time to find out.
 */
export function allowedRunner(runtime: Runtime, report: (error: unknown) => void): RunAllowed {
  return async (conversationId, call, options) => {
    try {
      return await ran(runtime, conversationId, call, options);
    } catch (error) {
      report(error);
      return { ok: false, result: labeledText(call.command, INTERRUPTED) };
    }
  };
}
