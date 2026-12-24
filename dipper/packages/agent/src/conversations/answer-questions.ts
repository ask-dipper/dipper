// Answering an open question, including the write or host access it approves. The conversation
// commit settles each set once and submits the answers to the model together when ready.
import { personKey } from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { ownConversation, touch, type Store } from "./conversations.ts";
import type { PendingGrant } from "./docs.ts";
import type { Ran, RunAllowed } from "./write-answer.ts";
import type { AnswerOutcome } from "@dipper/core";
import { startRunning, stopRunning } from "./running.ts";
import { settleQuestions, submitAnswers, finishWrite, type Starting } from "./questions-state.ts";

const context = BACKGROUND_CONTEXT;

/** Runs the allowed calls one by one, in the order asked, each once. */
async function runEach(
  run: RunAllowed,
  conversationId: ConversationId,
  starting: Pick<Starting, "calls" | "testRun">,
): Promise<Ran[]> {
  const ran: Ran[] = [];
  for (const call of starting.calls) {
    // In order, since a later call may build on an earlier one.
    ran.push(await run(conversationId, call, { testRun: starting.testRun }));
  }
  return ran;
}

/** The person's answer to one set of open questions, and what runs an allowed write. */
interface Answering {
  readonly questionsId: string;
  readonly answers: unknown;
  readonly run: RunAllowed;
  readonly onGrant?: ((grant: PendingGrant) => Promise<void>) | undefined;
}

/**
 * Answers one set of the agent's open questions. The first valid answer wins, checked in the same
 * commit that closes the questions, and a later one is refused with who answered first. An
 * allowed write then runs, once, since only the answer that closed its question starts it. Once no
 * set is left open, the answers reach the agent together as the person's message, each allowed
 * write's with its result.
 */
export async function answerQuestions(
  store: Store,
  email: string,
  id: string,
  { questionsId, answers, run, onGrant }: Answering,
): Promise<AnswerOutcome> {
  const conversation = await ownConversation(store, email, id);
  const by = personKey(email);
  const at = { harness: store.harness, conversation: conversation.id };
  let running: string | undefined;
  try {
    const settled = await conversation.commit(async (tx) => {
      const outcome = await settleQuestions(tx, at, by, { questionsId, answers, onGrant });
      if (!outcome.ok) {
        return outcome;
      }
      if (outcome.run !== undefined) {
        running = outcome.run.id;
        startRunning(at, running);
      }
      await touch(tx, { id: conversation.id, owner: by, message: outcome.message, now: store.now });
      return outcome;
    }, context);
    if (!settled.ok) {
      return settled;
    }
    const draft =
      settled.run === undefined
        ? settled.draft
        : await finishWrite(
            conversation,
            settled.run,
            await runEach(run, conversation.id, settled.run),
          );
    await submitAnswers(conversation, draft);
    return { ok: true };
  } finally {
    if (running !== undefined) {
      stopRunning(at, running);
    }
  }
}
