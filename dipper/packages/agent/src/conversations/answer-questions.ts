// Answering an open question. The conversation settles each set once, in its own commit, makes what
// the person allowed, and submits the answers to the model together when ready.
import { workUuid, type AnswerOutcome, type BeforeDecision } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { noteCard } from "../note-cards.ts";
import {
  infoFor,
  ownConversation,
  writableConversation,
  touch,
  type Store,
} from "./conversations.ts";
import { runEach, type AllowedWrite, type Ended, type RunAllowed } from "./allowed-work.ts";
import {
  closeWrite,
  finishWrite,
  settleQuestions,
  writeAnswered,
  type ReadyAnswers,
} from "./questions-state.ts";
import { whileRunning } from "./running.ts";
import { privateApproval, type ReadNoteQuestion } from "../chat/note-questions.ts";
import { originOfEntry } from "./activity.ts";

const context = BACKGROUND_CONTEXT;

/** The person's answer to one set of open questions, and what runs an allowed call. */
interface Answering {
  readonly by: string;
  readonly questionsId: string;
  readonly answers: unknown;
  readonly run: RunAllowed;
  readonly readNote: ReadNoteQuestion;
  /** Sends the answers to the AI model once they are ready, in their turn. */
  readonly submit: (conversation: Conversation, draft: ReadyAnswers | undefined) => Promise<void>;
  readonly beforeDecision?: BeforeDecision | undefined;
}

interface Asked {
  readonly by: string;
  readonly store: Store;
  readonly conversation: Conversation;
}

async function answerOther(
  { store, by, conversation }: Asked,
  { questionsId, answers, beforeDecision, submit }: Answering,
): Promise<AnswerOutcome> {
  const at = { harness: store.harness, conversation: conversation.id };
  const settled = await conversation.commit(async (tx) => {
    const outcome = await settleQuestions(
      tx,
      at,
      { by },
      {
        questionsId,
        answers,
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

interface Decision {
  readonly write: AllowedWrite;
  readonly allowed: boolean;
  readonly said: number | undefined;
}

/** Makes what the person allowed, for the request that led to the question. */
async function made(
  { store, by, conversation }: Asked,
  run: RunAllowed,
  { write, said }: Decision,
): Promise<Ended[]> {
  const { id } = conversation;
  const activity =
    said === undefined
      ? undefined
      : await originOfEntry(store.harness, conversation, said, context);
  return runEach(write.calls, async (call, index) =>
    run(
      {
        conversationId: id,
        person: by,
        operationId: workUuid("allowed", String(id), write.set, String(index)),
        activity,
        testRun: write.testRun === true,
      },
      call,
    ),
  );
}

/**
 * Answers a write's question. The chat closes the question before anything runs, so only the first
 * answer makes the change, and a change that Dipper stops partway is never made again.
 */
async function answerWrite(
  asked: Asked,
  answering: Answering,
  decision: Decision,
): Promise<AnswerOutcome> {
  const { store, by, conversation } = asked;
  const { write, allowed } = decision;
  await answering.beforeDecision?.();
  const closed = await conversation.commit(async (tx) => {
    const done = await closeWrite(tx, conversation.id, { write, by, allowed });
    if (done !== false) {
      const { message } = done;
      await touch(tx, { id: conversation.id, person: by, message, now: store.now });
    }
    return done;
  }, context);
  if (closed === false) {
    return answerOther(asked, answering);
  }
  if (!allowed) {
    await answering.submit(conversation, closed.draft);
    return { ok: true };
  }
  const ended = await made(asked, answering.run, decision);
  // They may have lost the chat while the change ran.
  await ownConversation(store, by, String(conversation.id));
  await answering.submit(conversation, await finishWrite(conversation, by, write, ended));
  return { ok: true };
}

/** The question can predate the first invitation. Never reopen a personal draft on Allow. */
async function approvalProblem(
  store: Store,
  id: string,
  answering: Answering,
  { calls }: AllowedWrite,
): Promise<string | undefined> {
  const problem = privateApproval(calls);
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
  const asked = { store, conversation, by: answering.by };
  const { questionsId, answers } = answering;
  const write = await writeAnswered(store.harness, conversation.id, {
    set: questionsId,
    answers,
    by: answering.by,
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
  return whileRunning(at, async () => answerWrite(asked, answering, write));
}
