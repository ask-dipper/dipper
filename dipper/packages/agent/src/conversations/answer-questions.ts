// Answering an open question. The kernel takes the answer about a write and carries it out
// (core's chat/allowed.ts). The conversation settles each other set once, in its own commit, and submits
// the answers to the model together when ready.
import {
  personKey,
  Refused,
  type AllowedWrite,
  type AnswerOutcome,
  type Approvals,
  type BeforeDecision,
  type PendingGrant,
} from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { noteCard } from "../note-cards.ts";
import { writableConversation, touch, type Store } from "./conversations.ts";
import {
  closeWrite,
  lostWrites,
  saveGrant,
  settleQuestions,
  writeAnswered,
  type ReadyAnswers,
} from "./questions-state.ts";
import { whileRunning } from "./running.ts";
import type { ReadNoteQuestion } from "../chat/note-questions.ts";
import { originOfEntry } from "./activity.ts";

const context = BACKGROUND_CONTEXT;

/** The person's answer to one set of open questions, and what carries out an allowed write. */
interface Answering {
  readonly questionsId: string;
  readonly answers: unknown;
  readonly approvals: Approvals;
  readonly readNote: ReadNoteQuestion;
  /** Sends the answers to the AI model once they are ready, in their turn. */
  readonly submit: (conversation: Conversation, draft: ReadyAnswers | undefined) => Promise<void>;
  readonly beforeDecision?: BeforeDecision | undefined;
  readonly onGrant?: ((grant: PendingGrant) => Promise<void>) | undefined;
}

interface Asked {
  readonly store: Store;
  readonly email: string;
  readonly conversation: Conversation;
}

async function answerOther(
  { store, email, conversation }: Asked,
  { questionsId, answers, approvals, onGrant, beforeDecision, submit }: Answering,
): Promise<AnswerOutcome> {
  const by = personKey(email);
  const at = { harness: store.harness, conversation: conversation.id };
  const lost = await lostWrites(store.harness, conversation.id, approvals);
  const settled = await conversation.commit(async (tx) => {
    const outcome = await settleQuestions(tx, at, by, {
      questionsId,
      answers,
      lost,
      onGrant,
      beforeDecision,
    });
    if (outcome.ok) {
      const { message } = outcome;
      await touch(tx, { id: conversation.id, person: by, message, now: store.now });
    }
    return outcome;
  }, context);
  if (!settled.ok) {
    return settled;
  }
  await submit(conversation, settled.draft);
  return { ok: true };
}

/**
 * Answers a write's question. The kernel has the answer before the chat closes the question, so
 * when Dipper stops in between, the kernel still carries it out and tells the chat.
 */
async function answerWrite(
  { store, email, conversation }: Asked,
  answering: Answering,
  {
    write,
    allowed,
    said,
  }: { readonly write: AllowedWrite; readonly allowed: boolean; readonly said: number | undefined },
): Promise<AnswerOutcome> {
  const by = personKey(email);
  const { approvals, onGrant, beforeDecision } = answering;
  await beforeDecision?.(write.grant ? "grant" : "write");
  if (write.grant !== undefined && onGrant !== undefined) {
    await saveGrant(write.grant, onGrant);
  }
  const request =
    said === undefined
      ? undefined
      : await originOfEntry(store.harness, conversation, said, context);
  const decided = await approvals.decide(write, allowed, request);
  const lost = await lostWrites(store.harness, conversation.id, approvals);
  const closed = await conversation.commit(async (tx) => {
    const decision = { write, by, allowed: decided.allowed };
    const done = await closeWrite(tx, conversation.id, decision, lost);
    if (done !== false) {
      const { message } = done;
      await touch(tx, { id: conversation.id, person: by, message, now: store.now });
    }
    return done;
  }, context);
  if (closed === false && !decided.mine) {
    return answerOther({ store, email, conversation }, answering);
  }
  if (decided.allowed) {
    await approvals.carryOut(write);
  } else if (closed !== false) {
    await answering.submit(conversation, closed.draft);
  }
  return { ok: true };
}

/**
 * Answers one set of the agent's open questions. The first valid answer wins, and a later one is
 * refused. Once no set is left open and no allowed write is running, the answers reach the agent
 * together as the person's message, each allowed write's with its result.
 */
export async function answerQuestions(
  store: Store,
  email: string,
  id: string,
  answering: Answering,
): Promise<AnswerOutcome> {
  const conversation = await writableConversation(store, email, id);
  const asked = { store, email, conversation };
  const { questionsId, answers } = answering;
  const write = await writeAnswered(store.harness, conversation.id, {
    set: questionsId,
    answers,
    by: personKey(email),
  });
  if (write === undefined) {
    return answerOther(asked, answering);
  }
  if ("problem" in write) {
    return { ok: false, message: write.problem };
  }
  const call = write.write.calls.find((item) => noteCard(item.command) !== undefined);
  if (write.allowed && call !== undefined) {
    const question = await answering.readNote(call);
    if (question.notePreview === undefined) {
      return { ok: false, message: question.effect ?? question.question };
    }
  }
  const at = { harness: store.harness, conversation: conversation.id };
  try {
    return await whileRunning(at, async () => answerWrite(asked, answering, write));
  } catch (error) {
    if (error instanceof Refused) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
}
