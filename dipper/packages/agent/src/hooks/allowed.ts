// Runs a write or external command once the person allowed it (concept/commands.md). Dipper runs
// the call it kept with its question, as the person who allowed it, so what runs is exactly what
// the person saw: the AI model doesn't send the call again, and can't change it on the way.
import { APPLY, CommandError, unreadVersion, type Envelope } from "@dipper/core";
import type { AllowedAs, CommandCall, Ran, RunAllowed } from "../conversations/allowed-work.ts";
import { WorkbookCreated } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { noteCard } from "../note-cards.ts";
import { personIn, type AgentContext, type Runtime } from "../runtime.ts";
import { textBlocks } from "../content/blocks.ts";
import { startCreatedTestRun } from "../routines/test-run.ts";
import { ranCommand } from "../command-runtime/run.ts";
import { labeledText } from "../content/result-label.ts";

function matchesFeedback(call: CommandCall, summary: string | undefined): boolean {
  return call.feedback !== undefined && call.feedback === summary;
}

/** Why the call can't run any more: what it goes to isn't what the person saw as they allowed it. */
async function changedSince(
  as: AgentContext,
  call: CommandCall,
  input: unknown,
): Promise<string | undefined> {
  const card = noteCard(call.command);
  if (card !== undefined && call.noteEvidence === undefined) {
    return card.unchecked;
  }
  if (call.command === "feedback.file") {
    const { summary } = await as.preview(call.command, input);
    return matchesFeedback(call, summary)
      ? undefined
      : "Feedback details changed. Ask again for approval before sending.";
  }
  return undefined;
}

/** Rejects when the command can't say whether it happened. The error holds no private details. */
function requireKnownOutcome({ command }: CommandCall, envelope: Envelope): void {
  // function.apply names each change it made and the one in doubt, which the person has to know.
  if (command !== APPLY && !envelope.ok && envelope.error.code === "unsure") {
    throw new CommandError(
      "unsure",
      "Dipper couldn't confirm the outcome of the approved command.",
    );
  }
}

/** What the person's answer adds to the call, for the command to hold to. */
const answeredWith = ({ noteEvidence, lasting, server }: CommandCall) => ({
  ...(noteEvidence === undefined ? {} : { approvedEvidence: noteEvidence }),
  ...(lasting === undefined ? {} : { lastingYes: lasting }),
  // mcp.call sends nothing when the server isn't what the person saw any more.
  ...(server === undefined ? {} : { confirmed: server }),
});

/**
 * Runs the call as the person who allowed it, from that conversation, through the registry, so role
 * checks and usage events apply as when the AI model runs a command.
 */
async function ran(
  runtime: Runtime,
  { conversationId, person, operationId, activity, testRun: wantsTestRun }: AllowedAs,
  call: CommandCall,
): Promise<Ran> {
  const input: unknown = JSON.parse(call.input);
  // Questions kept before a publish or a discard required a version can still be open.
  const missingVersion = unreadVersion(call.command, input);
  if (missingVersion !== undefined) {
    return { ok: false, result: labeledText(call.command, `invalid_input: ${missingVersion}`) };
  }
  const allower = await personIn(
    runtime,
    runtime.harness(),
    { conversationId, person },
    BACKGROUND_CONTEXT,
  );
  const changed = await changedSince(allower, call, input);
  if (changed !== undefined) {
    return { ok: false, result: labeledText(call.command, changed) };
  }
  const as = {
    ...allower,
    activity,
    ...answeredWith(call),
  };
  const allowed = {
    name: call.command,
    input,
    as,
    operationId,
  };
  const { envelope, result } = await ranCommand(runtime, allowed);
  requireKnownOutcome(call, envelope);
  const text = textBlocks(result.output ?? []).join("\n");
  const testRun =
    wantsTestRun && call.command === "routine.create" && envelope.ok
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

/** What runs allowed calls. One that breaks instead of answering is reported, then rejects. */
export function allowedRunner(runtime: Runtime, report: (error: unknown) => void): RunAllowed {
  return async (at, call) => {
    try {
      return await ran(runtime, at, call);
    } catch (error) {
      if (!(error instanceof CommandError && error.code === "unsure")) {
        report(error);
      }
      throw error;
    }
  };
}
