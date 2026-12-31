// Answering an open question. The kernel takes the answer about a write and carries it out
// (core's chat/allowed.ts). The conversation settles each other set once, in its own commit, and submits
// the answers to the model together when ready.
import {
  isRoutineKey,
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
import { infoFor, writableConversation, touch, type Store } from "./conversations.ts";
import {
  askerOf,
  closeWrite,
  lostWrites,
  saveGrant,
  settleQuestions,
  writeAnswered,
  type ReadyAnswers,
} from "./questions-state.ts";
import { whileRunning } from "./running.ts";
import { privateApproval, type ReadNoteQuestion } from "../chat/note-questions.ts";
import { originOfEntry } from "./activity.ts";

const context = BACKGROUND_CONTEXT;

/** The person's answer to one set of open questions, and what carries out an allowed write. */
interface Answering {
  readonly as: Answerer;
  readonly questionsId: string;
  readonly answers: unknown;
  readonly approvals: Approvals;
  readonly readNote: ReadNoteQuestion;
  /** Sends the answers to the AI model once they are ready, in their turn. */
  readonly submit: (conversation: Conversation, draft: ReadyAnswers | undefined) => Promise<void>;
  readonly beforeDecision?: BeforeDecision | undefined;
  readonly onGrant?: ((grant: PendingGrant) => Promise<void>) | undefined;
}

/** Whose answer it is: the person's own, or the routine's, given by someone who looks after it. */
export interface Answerer {
  readonly by: string;
  readonly approver?: string | undefined;
}

interface Asked extends Answerer {
  readonly store: Store;
  readonly conversation: Conversation;
}

/**
 * Whom the person answers this set as. What a routine of the workspace's asks is answered by
 * anyone who looks after it, and then goes on with the routine's access, never theirs.
 */
export async function answererOf(
  { harness, ids, workspace }: Store,
  email: string,
  conversation: string,
  set: string,
): Promise<Answerer> {
  const person = personKey(email);
  const id = ids.get(conversation);
  if (id === undefined) {
    return { by: person };
  }
  const asked = await askerOf(harness, id, set);
  return asked !== undefined &&
    isRoutineKey(asked) &&
    (await workspace.managed(person)).includes(asked)
    ? { by: asked, approver: person }
    : { by: person };
}

async function answerOther(
  { store, by, approver, conversation }: Asked,
  { questionsId, answers, approvals, onGrant, beforeDecision, submit }: Answering,
): Promise<AnswerOutcome> {
  const at = { harness: store.harness, conversation: conversation.id };
  const lost = await lostWrites(store.harness, conversation.id, approvals);
  const settled = await conversation.commit(async (tx) => {
    const outcome = await settleQuestions(
      tx,
      at,
      { by, approver },
      {
        questionsId,
        answers,
        lost,
        onGrant,
        beforeDecision,
      },
    );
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
  { store, by, approver, conversation }: Asked,
  answering: Answering,
  {
    write,
    allowed,
    said,
  }: { readonly write: AllowedWrite; readonly allowed: boolean; readonly said: number | undefined },
): Promise<AnswerOutcome> {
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
    return answerOther({ store, by, approver, conversation }, answering);
  }
  if (decided.allowed) {
    await approvals.carryOut(write);
  } else if (closed !== false) {
    await answering.submit(conversation, closed.draft);
  }
  return { ok: true };
}

/** The question can predate the first invitation. Never reopen a personal draft on Allow. */
async function approvalProblem(
  store: Store,
  id: string,
  answering: Answering,
  { calls }: AllowedWrite,
): Promise<string | undefined> {
  const problem = privateApproval(calls, answering.as.by);
  if (problem !== undefined && (await infoFor(store, id))?.shared === true) {
    return problem;
  }
  const call = calls.find((item) => noteCard(item.command) !== undefined);
  if (call !== undefined) {
    const question = await answering.readNote(call);
    if (question.notePreview === undefined) {
      return question.effect ?? question.question;
    }
  }
  return undefined;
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
  const asked = { store, conversation, ...answering.as };
  const { questionsId, answers } = answering;
  const write = await writeAnswered(store.harness, conversation.id, {
    set: questionsId,
    answers,
    ...answering.as,
  });
  if (write === undefined) {
    return answerOther(asked, answering);
  }
  if ("problem" in write) {
    return { ok: false, message: write.problem };
  }
  if (write.allowed) {
    const message = await approvalProblem(store, id, answering, write.write);
    if (message !== undefined) {
      return { ok: false, message };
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
