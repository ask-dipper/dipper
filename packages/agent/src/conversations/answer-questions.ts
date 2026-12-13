// Answering an open question, including the write or host access it approves. The conversation
// commit settles each set once and submits the answers to the model together when ready.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Draft } from "@earendil-works/chord";
import type { Conversation, ConversationId } from "@earendil-works/pi-durable";
import { ownConversation, personKey, touch, type Store } from "./conversations.ts";
import {
  QuestionsDoc,
  type CommandCall,
  type OpenSet,
  type PendingGrant,
  type QuestionsState,
} from "./docs.ts";
import type { RunAllowed } from "../hooks/allowed.ts";
import {
  allowedAnswer,
  allows,
  allowsAlwaysForRoutine,
  refusedAnswer,
  wantsTestRun,
  type AskedWrite,
  type Ran,
} from "../hooks/writes.ts";
import type { Answer } from "../browser.ts";
import type { AnswerOutcome } from "../types.ts";
import { grantChosen } from "../routines/routine-grants.ts";
import { answerText, checkAnswers } from "./questions.ts";
import { settleCutOff, startRunning, stopRunning } from "./running.ts";
import { messageEntry } from "./message-entry.ts";

const context = BACKGROUND_CONTEXT;

type Refused = Extract<AnswerOutcome, { ok: false }>;

/** A write the person just allowed, for Dipper to run: the set that asked, and what it asked. */
interface Starting extends AskedWrite {
  readonly id: string;
  readonly testRun?: boolean | undefined;
  readonly grant?: PendingGrant | undefined;
}

function pendingGrantFor(open: OpenSet, answers: readonly Answer[]): PendingGrant | undefined {
  return grantChosen(open.routineGrant, allowsAlwaysForRoutine(answers));
}

function recordOneShotHost(
  doc: Draft<QuestionsState>,
  open: OpenSet,
  answers: readonly Answer[],
  grant: PendingGrant | undefined,
): void {
  if (open.kind === "host" && open.host !== undefined && allows(answers) && grant === undefined) {
    doc.hosts.push(open.host);
  }
}

function startingWriteFor(
  open: OpenSet,
  calls: CommandCall[],
  answers: readonly Answer[],
  grant: PendingGrant | undefined,
): Starting {
  const question = open.questions[0]?.question ?? "";
  const testRun = open.testRun === true && wantsTestRun(answers) ? { testRun: true } : {};
  const granted = grant === undefined ? {} : { grant };
  return { id: open.id, calls, question, ...testRun, ...granted };
}

/**
 * Settles one set of questions with checked answers, in the commit. An allowed host joins the
 * conversation's hosts unless scoped as a permanent routine grant. An allowed write is returned
 * for Dipper to run, and its answer waits for the result.
 */
function settle(
  doc: Draft<QuestionsState>,
  open: OpenSet,
  answers: unknown,
  by: string,
): { readonly run?: Starting; readonly grant?: PendingGrant } | Refused {
  const checked = checkAnswers(open.questions, answers);
  if ("problem" in checked) {
    return { ok: false, message: checked.problem };
  }
  doc.closed[open.id] = by;
  doc.open = doc.open.filter((each) => each.id !== open.id);
  const { kind, questions } = open;
  doc.settled = [...(doc.settled ?? []), { kind, questions, answers: checked.answers }];
  const grant = pendingGrantFor(open, checked.answers);
  recordOneShotHost(doc, open, checked.answers, grant);
  const calls = kind === "write" ? callsOf(open) : [];
  if (calls.length === 0) {
    doc.pending.push(answerText(questions, checked.answers));
    return grant === undefined ? {} : { grant };
  }
  return settleWrite(doc, startingWriteFor(open, calls, checked.answers, grant), checked.answers);
}

/**
 * The calls a write set asks about: several for a code run's changes, else one. Copied out of the
 * document, which can't be read once the commit ends.
 */
function callsOf(open: OpenSet): CommandCall[] {
  const asking = open.calls ?? (open.call === undefined ? [] : [open.call]);
  return asking.map(({ command, input }) => ({ command, input }));
}

/**
 * Settles the question about a write. A refusal is the answer as it is. An Allow marks the write
 * as running, in the commit that closed its question, so a second Allow finds nothing to run.
 */
function settleWrite(
  doc: Draft<QuestionsState>,
  asked: Starting,
  answers: readonly Answer[],
): { readonly run?: Starting } {
  if (!allows(answers)) {
    doc.pending.push(refusedAnswer(asked, answers));
    return {};
  }
  doc.running = [...(doc.running ?? []), asked.id];
  return { run: asked };
}

/** The answers as one message, and their place among the conversation's answered sets. */
interface Answers {
  readonly text: string;
  readonly answered: number;
}

/**
 * The answers as the person's one message, once no set is left open and no allowed write is
 * still running. Undefined while some are, or when there is nothing to send.
 */
function ready(doc: Draft<QuestionsState>): Answers | undefined {
  const waiting = doc.open.length + (doc.running ?? []).length;
  if (waiting > 0 || doc.pending.length === 0) {
    return undefined;
  }
  const text = doc.pending.join(" ");
  const answered = (doc.answered ?? []).length;
  doc.answered = [...(doc.answered ?? []), { text, sets: doc.settled ?? [] }];
  doc.pending = [];
  doc.settled = [];
  return { text, answered };
}

/** Send the collected answers and their transcript reference together once all sets close. */
async function submitAnswers(
  conversation: Conversation,
  answers: Answers | undefined,
): Promise<void> {
  if (answers !== undefined) {
    await conversation.submit(
      {
        type: "input",
        content: answers.text,
        entry: messageEntry({ answered: answers.answered }),
      },
      context,
    );
  }
}

/** The refusal for questions that aren't open: who answered them, when someone did. */
function closedMessage(doc: Draft<QuestionsState>, questionsId: string): Refused {
  const first = doc.closed[questionsId];
  const message =
    first === undefined ? "These questions are closed." : `Already answered by ${first}.`;
  return { ok: false, message, closed: true };
}

/** Each call's ID in `ran`: the set's own, or with its place when the set asked about several. */
const ranIds = ({ id, calls }: Starting): string[] =>
  calls.length === 1 ? [id] : calls.map((_call, index) => `${id}.${String(index + 1)}`);

function ranEntry(command: string, outcome: Ran | undefined) {
  return {
    command,
    ok: outcome?.ok ?? false,
    ...(outcome?.openedApp === undefined ? {} : { openedApp: outcome.openedApp }),
    ...(outcome?.openedConversation === undefined
      ? {}
      : { conversation: outcome.openedConversation }),
  };
}

/** Keeps how an allowed write went, as its answer. Returns the answers once they are ready. */
async function finish(
  conversation: Conversation,
  run: Starting,
  ran: readonly Ran[],
): Promise<Answers | undefined> {
  return conversation.commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, conversation.id);
    doc.running = (doc.running ?? []).filter((id) => id !== run.id);
    const ranNow = { ...doc.ran };
    for (const [index, id] of ranIds(run).entries()) {
      ranNow[id] = ranEntry(run.calls[index]?.command ?? "", ran[index]);
    }
    doc.ran = ranNow;
    doc.pending.push(allowedAnswer(run, ran, { grant: run.grant }));
    return ready(doc);
  }, context);
}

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

type Settled =
  | {
      readonly ok: true;
      readonly text: Answers | undefined;
      readonly run: Starting | undefined;
      readonly grant: PendingGrant | undefined;
    }
  | Refused;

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
    const settled = await conversation.commit(async (tx): Promise<Settled> => {
      const doc = await tx.doc(QuestionsDoc, conversation.id);
      const open = doc.open.find((each) => each.id === questionsId);
      if (open === undefined) {
        return closedMessage(doc, questionsId);
      }
      const outcome = settle(doc, open, answers, by);
      if ("ok" in outcome) {
        return outcome;
      }
      if (outcome.run !== undefined) {
        running = outcome.run.id;
        startRunning(at, running);
      }
      await touch(tx, {
        id: conversation.id,
        owner: by,
        message: doc.pending.join(" "),
        now: store.now,
      });
      // A write a stopped process left running would hold these answers back for good.
      const cutOff = settleCutOff(doc, at);
      if (cutOff !== undefined) {
        doc.pending.push(cutOff);
      }
      const grant = outcome.grant ?? outcome.run?.grant;
      return { ok: true, text: ready(doc), run: outcome.run, grant };
    }, context);
    if (!settled.ok) {
      return settled;
    }
    if (settled.grant !== undefined && onGrant !== undefined) {
      await onGrant(settled.grant);
    }
    const text =
      settled.run === undefined
        ? settled.text
        : await finish(conversation, settled.run, await runEach(run, conversation.id, settled.run));
    await submitAnswers(conversation, text);
    return { ok: true };
  } finally {
    // A commit or grant write can fail before the allowed command starts. Release the in-process
    // mark as well so the next message or answer can recover anything the commit left behind.
    if (running !== undefined) {
      stopRunning(at, running);
    }
  }
}
