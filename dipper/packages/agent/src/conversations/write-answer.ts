// The answer about a write belongs to the conversation. The chat shows the choice while the
// model also receives a note about the calls that ran or the scope of a refusal.
import { escapeClosingTag, type CommandCall, type Ended, type PendingGrant } from "@dipper/core";
import { labeledText } from "../content/result-label.ts";
import type { Answer } from "../browser.ts";
import { dipperNote } from "../content/notes.ts";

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
  escapeClosingTag(`${call.command} with ${call.input}`, "dipper-note");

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

function permissionScopeNote(call: CommandCall, grant: PendingGrant | undefined): string {
  if (call.lasting === true) {
    return "They also let this function run without asking until its code changes, up to that limit. function.approval.revoke takes that back.";
  }
  return grant === undefined
    ? "Their permission covered that one call, never a later or changed one."
    : `Dipper also saved standing permission for this routine (${escapeClosingTag(grant.label, "dipper-note")}).`;
}

/** Describe only what the worker confirmed. A cut-off call may have taken effect. */
function outcome(command: string, ended: Ended | undefined): string {
  if (ended === undefined) {
    return "Not run.";
  }
  if ("why" in ended) {
    if (ended.why === null) {
      return "The outcome is unconfirmed. It may or may not have taken effect. Check what changed before asking to run it again.";
    }
    return `It stopped. ${escapeClosingTag(labeledText(command, ended.why), "dipper-note")}`;
  }
  const result = escapeClosingTag(ended.result, "dipper-note");
  return `It ${ended.ok ? "worked" : "failed"}. Its result:\n${result}`;
}

/**
 * The person's Allow of a write or external command, after Dipper ran it: their choice as the
 * chat shows it ("Allowed: Publish Weekly sales"), then a note with how the call went, so the AI
 * model never runs it itself.
 */
export function allowedAnswer(asked: AskedWrite, ran: readonly Ended[]): string {
  const [only, ...more] = asked.calls;
  const [first] = ran;
  if (only !== undefined && first !== undefined && more.length === 0) {
    const extra =
      "why" in first || first.testRunNote === undefined
        ? ""
        : ` ${escapeClosingTag(first.testRunNote, "dipper-note")}`;
    const note = `The person allowed ${whatOf(only)}. Don't run it again: say how it went. ${permissionScopeNote(only, asked.grant)}${extra} ${outcome(only.command, first)}`;
    return noted(asked, "Allowed", note)();
  }
  const each = asked.calls.map(
    (call, index) => `${String(index + 1)}. ${whatOf(call)}: ${outcome(call.command, ran[index])}`,
  );
  const note = `The person allowed these ${String(asked.calls.length)} calls. Don't run them yourself: say how each went, including any that didn't run. Their permission covered these calls, never a later or changed one.\n${each.join("\n")}`;
  return noted(asked, "Allowed", note)();
}
