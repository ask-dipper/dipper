// A publication card keeps the command, not the draft. Read it as the current viewer
// on every snapshot and stream connection, and before accepting an Allow.
import type { CommandCall } from "@dipper/core";
import type { OpenQuestions, Question } from "../browser.ts";
import type { OpenSet } from "../conversations/docs.ts";
import type { ChatBackend } from "../runtime.ts";
import { writeQuestion } from "../hooks/wordings.ts";

export type ReadNoteQuestion = (call: CommandCall) => Promise<Question>;

export function noteQuestionFor(backend: ChatBackend, email: string): ReadNoteQuestion {
  return async ({ command, input, noteEvidence }) => {
    const as = await backend.contextOf(email);
    const args: unknown = JSON.parse(input);
    const shown = await as.preview(command, args);
    // Build from scratch: an older card may have saved the words or a summary.
    const question = writeQuestion(command, args, shown);
    const refusal =
      noteEvidence === undefined
        ? "This approval didn't check the note's evidence. Ask again for approval before publishing."
        : (shown.refusal ??
          (shown.summary !== undefined && shown.noteEvidence !== noteEvidence
            ? "The note's evidence or correction changed. Ask again for approval before publishing."
            : undefined));
    if (shown.summary === undefined || refusal !== undefined) {
      return {
        ...(shown.retryNote === true && noteEvidence !== undefined && { retryNote: true }),
        header: question.header,
        question: "This note can’t be published.",
        effect: refusal ?? "This version is no longer available to you.",
        options: question.options.filter(({ label }) => label === "Don't allow"),
      };
    }
    return { ...question, notePreview: shown.summary };
  };
}

// A snapshot or reconnect should not wait on the full approval check. Allow still
// uses the unabridged read and never treats a timeout as permission.
async function snapshot(call: CommandCall, read: ReadNoteQuestion): Promise<Question> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Question>((finish) => {
    timer = setTimeout(() => {
      finish({
        header: "Permission",
        question: "Dipper can’t check this note right now.",
        retryNote: true,
        options: [{ label: "Don't allow", description: "Don't publish the note." }],
      });
    }, 2000);
  });
  try {
    return await Promise.race([read(call), deadline]);
  } finally {
    clearTimeout(timer);
  }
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
    questions: call?.command === "note.publish" ? [await snapshot(call, read)] : questions,
    ...(owner === undefined ? {} : { by: by ?? owner }),
  };
}
