// The answer about a write belongs to the conversation. The chat shows the choice while the
// model also receives a note about the calls that ran or the scope of a refusal.
import { contextCommand } from "../command-runtime/context.ts";
import { escapeClosingTag } from "@dipper/core";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { Answer } from "../browser.ts";
import { dipperNote } from "../content/notes.ts";
import type { CommandCall, PendingGrant } from "./docs.ts";

/**
 * The writes or external commands Dipper asked about in one question, and the question the person
 * saw. A code run's changes are asked about together (concept/sandbox.md).
 */
export interface AskedWrite {
  readonly calls: readonly CommandCall[];
  /** The question, such as "Publish Weekly sales?". */
  readonly question: string;
  /** The standing permission saved with this answer, if the person chose one. */
  readonly grant?: PendingGrant | undefined;
}

/** A call as the note names it. A closing tag inside the input is broken up, so the note ends where Dipper ends it. */
export const whatOf = (call: CommandCall): string =>
  contextCommand(call.command)
    ? call.command
    : escapeClosingTag(`${call.command} with ${call.input}`, "dipper-note");

/** The person's choice as the chat shows it, then what it means for the AI model, in a note. */
function noted({ question }: AskedWrite, choice: string, note: string) {
  const shown = `${choice}: ${question.replace(/\?$/, "")}`;
  return (typed: readonly string[] = []): string =>
    `${[shown, ...typed].join(". ")}${dipperNote(note)}`;
}

/**
 * The person's refusal of a write or external command: their choice as the chat shows it ("Not
 * allowed: Publish Weekly sales"), with anything they typed, then a note that it is final. A
 * refused batch runs none of its calls.
 */
export function refusedAnswer(asked: AskedWrite, answers: readonly Answer[]): string {
  const typed = answers.flatMap(({ other }) => (other === undefined ? [] : [other]));
  const [only, ...more] = asked.calls;
  const note =
    only !== undefined && more.length === 0
      ? `The person didn't allow ${whatOf(only)}. Don't run it or try another way.`
      : `The person didn't allow these ${String(asked.calls.length)} calls, so none of them ran: ${asked.calls.map(whatOf).join("; ")}. Don't run them or try another way.`;
  return noted(asked, "Not allowed", note)(typed);
}

/** How an allowed call went when Dipper ran it: whether it worked, and what the AI model reads. */
export interface Ran {
  readonly ok: boolean;
  /** The command's result or error, labeled as a tool result is. */
  readonly result: string;
  readonly openedApp?: { readonly app: string; readonly path: string; readonly title: string };
  readonly openedConversation?: string | undefined;
  readonly testRunNote?: string | undefined;
}

/** Runs an allowed call of a conversation once, and says how it went. It never throws. */
export type RunAllowed = (
  conversationId: ConversationId,
  call: CommandCall,
  options?: { readonly testRun?: boolean | undefined },
) => Promise<Ran>;

function permissionScopeNote(grant: PendingGrant | undefined): string {
  return grant === undefined
    ? "Their permission covered that one call, never a later or changed one."
    : `Dipper also saved standing permission for this routine (${escapeClosingTag(grant.label, "dipper-note")}).`;
}

/**
 * The person's Allow of a write or external command, after Dipper ran it: their choice as the
 * chat shows it ("Allowed: Publish Weekly sales"), then a note with how the call went, so the AI
 * model never runs it itself.
 */
export function allowedAnswer(asked: AskedWrite, ran: readonly Ran[]): string {
  const went = ({ ok }: Ran) => (ok ? "it worked" : "it failed");
  // The result is data, and a closing tag inside it is broken up as one inside the input is.
  const data = ({ result }: Ran) => escapeClosingTag(result, "dipper-note");
  const [only, ...more] = asked.calls;
  const [first] = ran;
  if (only !== undefined && first !== undefined && more.length === 0) {
    const extra =
      first.testRunNote === undefined
        ? ""
        : ` ${escapeClosingTag(first.testRunNote, "dipper-note")}`;
    const note = `The person allowed ${whatOf(only)}. Dipper ran that exact call once, and ${went(first)}. Don't run it again: say how it went. ${permissionScopeNote(asked.grant)}${extra} Its result:\n${data(first)}`;
    return noted(asked, "Allowed", note)();
  }
  const each = asked.calls.map((call, index) => {
    const one = ran[index] ?? { ok: false, result: "Not run." };
    return `${String(index + 1)}. ${whatOf(call)}: ${went(one)}. Its result:\n${data(one)}`;
  });
  const note = `The person allowed these ${String(asked.calls.length)} calls. Dipper ran each exact call once, one by one. Don't run them again: say how each went. Their permission covered these calls, never a later or changed one.\n${each.join("\n")}`;
  return noted(asked, "Allowed", note)();
}
