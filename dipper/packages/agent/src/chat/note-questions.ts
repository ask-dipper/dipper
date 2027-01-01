// A publication card keeps the command, not the draft. Read it as the current viewer
// when the card opens, on explicit retry and before accepting an Allow.
import type { CommandCall } from "../conversations/allowed-work.ts";
import type { OpenQuestions, Question } from "../browser.ts";
import type { OpenSet } from "../conversations/docs.ts";
import type { ChatBackend, WritePreview } from "../runtime.ts";
import { writeQuestion } from "../hooks/wordings.ts";
import { noteCard } from "../note-cards.ts";

export type ReadNoteQuestion = (call: CommandCall) => Promise<Question>;

/** Why nothing can be allowed: the approval checked nothing, or something it checked changed. */
function refusalOf(
  command: string,
  shown: WritePreview,
  checked: string | undefined,
): string | undefined {
  const card = noteCard(command);
  if (checked === undefined) {
    return card?.unchecked;
  }
  const changed = shown.summary !== undefined && shown.noteEvidence !== checked;
  return shown.refusal ?? (changed ? card?.changed : undefined);
}

export function noteQuestionFor(backend: ChatBackend, email: string): ReadNoteQuestion {
  return async ({ command, input, noteEvidence }) => {
    const as = await backend.contextOf(email);
    const args: unknown = JSON.parse(input);
    const shown = await as.preview(command, args);
    // Build from scratch: an older card may have saved the words or a summary.
    const question = writeQuestion(command, args, shown);
    const refusal = refusalOf(command, shown, noteEvidence);
    if (shown.summary === undefined || refusal !== undefined) {
      return {
        ...(shown.retryNote === true && noteEvidence !== undefined && { retryNote: true }),
        header: question.header,
        question: noteCard(command)?.refused ?? question.question,
        effect: refusal ?? "This version is no longer available to you.",
        options: question.options.filter(({ label }) => label === "Don't allow"),
      };
    }
    return { ...question, notePreview: shown.summary };
  };
}

// Concurrent mounts/reconnects can share the in-flight check, never a completed
// result. Allow bypasses this map entirely and reads again before execution.
export function noteChecks(
  backend: ChatBackend,
): (email: string, conversation: string, set: string) => ReadNoteQuestion {
  const pending = new Map<string, Promise<Question>>();
  return (email, conversation, set) => async (call) => {
    const key = JSON.stringify([email, conversation, set, call]);
    const existing = pending.get(key);
    if (existing) {
      return existing;
    }
    // Bound the entire read, including context and store calls outside Cube.
    const expired = Promise.withResolvers<Question>();
    const timer = setTimeout(() => {
      expired.resolve({
        header: "Permission",
        question: noteCard(call.command)?.refused ?? "",
        effect: "Dipper can’t check this note right now.",
        retryNote: true,
        options: [{ label: "Don't allow", description: "" }],
      });
    }, 30_000);
    const result = Promise.race([noteQuestionFor(backend, email)(call), expired.promise]);
    pending.set(key, result);
    try {
      return await result;
    } finally {
      clearTimeout(timer);
      pending.delete(key);
    }
  };
}

function checking(call: CommandCall): Question {
  return {
    header: "Permission",
    question: writeQuestion(call.command, JSON.parse(call.input), {
      title: undefined,
      summary: undefined,
    }).question,
    effect: "Checking the note…",
    checkingNote: true,
    options: [{ label: "Don't allow", description: "" }],
  };
}

/** Streams and deferred snapshots never block on a preview: a note's card says it is checking, and
 * the page asks for the full one. */
export async function displayedQuestions(
  { id, kind, call, questions }: OpenSet,
  read?: ReadNoteQuestion,
): Promise<OpenQuestions> {
  if (call === undefined || noteCard(call.command) === undefined) {
    return { id, kind, questions };
  }
  return { id, kind, questions: [read === undefined ? checking(call) : await read(call)] };
}
