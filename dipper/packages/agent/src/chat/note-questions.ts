// A publication card keeps the command, not the draft. Read it as the current viewer
// on every snapshot and stream connection, and before accepting an Allow.
import type { CommandCall } from "@dipper/core";
import type { OpenQuestions, Question } from "../browser.ts";
import type { OpenSet } from "../conversations/docs.ts";
import type { ChatBackend } from "../runtime.ts";
import { writeQuestion } from "../hooks/wordings.ts";

export type ReadNoteQuestion = (call: CommandCall) => Promise<Question>;

export function noteQuestionFor(backend: ChatBackend, email: string): ReadNoteQuestion {
  return async ({ command, input }) => {
    const as = await backend.contextOf(email);
    const args: unknown = JSON.parse(input);
    const shown = await as.preview(command, args);
    // Build from scratch: an older card may have saved the words or a summary.
    const question = writeQuestion(command, args, shown);
    if (shown.summary === undefined || shown.refusal !== undefined) {
      return {
        header: question.header,
        question: "This note can’t be published.",
        effect: shown.refusal ?? "This version is no longer available to you.",
        options: question.options.filter(({ label }) => label === "Don't allow"),
      };
    }
    return { ...question, notePreview: shown.summary };
  };
}

export async function displayedQuestions(
  { id, kind, questions, call, by }: OpenSet,
  read: ReadNoteQuestion,
  /** In a shared chat its owner, whose questions don't say so. */
  owner?: string,
): Promise<OpenQuestions> {
  return {
    id,
    kind,
    questions: call?.command === "note.publish" ? [await read(call)] : questions,
    ...(owner === undefined ? {} : { by: by ?? owner }),
  };
}
