// Which instruction started a turn (concept/commands.md). Followed runs keep the entry ID.
// The decision model reads the same instruction, with the preceding words for typed messages.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, EntryId, EntryRecord, Harness } from "@earendil-works/pi-durable";
import { newestFirst, type Transcript } from "../content/transcript.ts";
import { followedSaidOf } from "./followed-entry-data.ts";
import { routineTurnOf } from "./routine-entry-data.ts";
import { messageDataOf } from "./message-entry.ts";
import { permissionAnswer } from "./permission-choices.ts";
import type { Answer, AnsweredSet, Question } from "../browser.ts";

export interface Instruction {
  readonly id: EntryId;
  readonly kind: "message" | "answers" | "routine";
  /** What the person typed or picked, or the routine's prompt. */
  readonly text: string;
  /** The questions the person answered, for answers they picked. */
  readonly asked?: string | undefined;
}

/**
 * What an entry says of the person's instruction: the instruction itself, "none" when it ends the
 * search without one, or "skip" when the instruction is an older one.
 */
type Found = Instruction | "none" | "skip";

/** One answer in the person's words, and the question with what the options they picked meant. */
function answered(question: Question, answer: Answer | undefined) {
  const { picked = [], other, note = "" } = answer ?? {};
  const chosen = [...picked, ...(other === undefined ? [] : [other])].join(", ");
  const meant = question.options.flatMap(({ label, description }) =>
    picked.includes(label) && description !== "" ? [`"${label}": ${description}`] : [],
  );
  return {
    said: chosen === "" ? "(left blank)" : `${chosen}${note === "" ? "" : ` (${note})`}`,
    asked: [question.question, ...meant].join("\n"),
  };
}

/** Numbered when there are several, so each answer lines up with its question. */
const numbered = (lines: readonly string[]): string =>
  lines.length === 1
    ? lines.join("")
    : lines.map((line, index) => `${String(index + 1)}. ${line}`).join("\n");

/** Whether the person didn't allow one of the changes or web hosts asked about. */
const hasRefusal = (sets: readonly AnsweredSet[]): boolean =>
  sets.some(({ kind, answers }) => kind !== "ask" && !permissionAnswer(answers).allowed);

/**
 * What the person's answers say. A refusal ends the search, so no older request is reached past it.
 * Answers to the agent's own questions are the person's words. An Allow alone covers only what it
 * allowed, so the request before it still stands.
 */
function answersFound(id: EntryId, sets: readonly AnsweredSet[]): Found {
  if (hasRefusal(sets)) {
    return "none";
  }
  const each = sets.flatMap(({ kind, questions, answers }) =>
    kind === "ask"
      ? questions.map((question, index) =>
          answered(
            question,
            answers.find((answer) => answer.question === index),
          ),
        )
      : [],
  );
  return each.length === 0
    ? "skip"
    : {
        id,
        kind: "answers",
        text: numbered(each.map(({ said }) => said)),
        asked: numbered(each.map(({ asked }) => asked)),
      };
}

/**
 * Skip entries that started no turn. A refusal, a message without typed text or a recurring
 * routine starts a turn with no instruction, which stops the search.
 */
function ownInstruction(entry: EntryRecord): Found {
  const data = messageDataOf(entry);
  if (data !== undefined) {
    if (data.sets !== undefined && data.sets.length > 0) {
      return answersFound(entry.id, data.sets);
    }
    const text = data.answered === undefined ? (data.text ?? "").trim() : "";
    return text === "" ? "none" : { id: entry.id, kind: "message", text };
  }
  const prompt = routineTurnOf(entry);
  if (prompt === undefined) {
    return "skip";
  }
  return prompt === null ? "none" : { id: entry.id, kind: "routine", text: prompt };
}

/**
 * A followed run can carry only the original instruction its note names. Read back to it, since a
 * refusal in between ends the search.
 */
async function instructionOf(
  entry: EntryRecord,
  older: AsyncGenerator<EntryRecord>,
): Promise<Found> {
  const said = followedSaidOf(entry);
  if (said === undefined) {
    return ownInstruction(entry);
  }
  for (let next = await older.next(); next.done !== true; next = await older.next()) {
    if (next.value.id === said) {
      const found = ownInstruction(next.value);
      return found === "skip" ? "none" : found;
    }
    if (said === null || hasRefusal(messageDataOf(next.value)?.sets ?? [])) {
      return "none";
    }
  }
  return "none";
}

/** Whether the entry started a turn of Dipper's own: a followed run that ended, or a routine. */
const startedByDipper = (entry: EntryRecord): boolean =>
  followedSaidOf(entry) !== undefined || routineTurnOf(entry) !== undefined;

/**
 * The earlier entries that can supply the agent's preceding words, and any messages or
 * answers of the person's among them. Stop at a refusal, a blank message or a turn Dipper started.
 */
async function* earlierEntries(entries: AsyncIterable<EntryRecord>) {
  for await (const entry of entries) {
    const older = startedByDipper(entry) ? "none" : ownInstruction(entry);
    yield { entry, instruction: typeof older === "string" ? undefined : older };
    if (older === "none") {
      return;
    }
  }
}

export interface Turn {
  readonly instruction: Instruction;
  readonly byDipper: boolean;
  readonly earlier: ReturnType<typeof earlierEntries>;
}

/** Leave the walk positioned just before the instruction. */
export async function newestInstruction(conversation: Transcript): Promise<Turn | undefined> {
  const entries = newestFirst(conversation);
  for (let next = await entries.next(); next.done !== true; next = await entries.next()) {
    const entry = next.value;
    const instruction = await instructionOf(entry, entries);
    if (instruction === "none") {
      return undefined;
    }
    if (instruction !== "skip") {
      return {
        instruction,
        byDipper: startedByDipper(entry),
        earlier: earlierEntries(entries),
      };
    }
  }
  return undefined;
}

const isConversationId = (value: number): value is ConversationId =>
  Number.isSafeInteger(value) && value > 0;

/** Which instruction to keep with a run so its follow-up uses the same one. */
export async function instructionIdFor(harness: Harness, id: string): Promise<number | undefined> {
  const number = Number(id);
  const conversation = isConversationId(number)
    ? await harness.conversation(number, BACKGROUND_CONTEXT)
    : undefined;
  return conversation === undefined
    ? undefined
    : (await newestInstruction(conversation))?.instruction.id;
}
