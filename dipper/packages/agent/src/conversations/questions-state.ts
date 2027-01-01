// The only owner of the conversation's live question state. Completed answers belong to
// transcript entries. Keep only undelivered answers and recent notifications here.
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
  LiveDoc,
  type DocumentWatch,
  type DocumentReader,
  type Harness,
  type HookApi,
  type Tx,
  type Conversation,
  type ConversationId,
} from "@earendil-works/pi-durable";
import type { Draft } from "@earendil-works/chord";
import { QuestionsDoc } from "./questions-doc.ts";
import type { RunningIn } from "./running.ts";
import type { OpenSet, QuestionsState } from "./docs.ts";
import { allowedAnswer, refusedAnswer, type AskedWrite } from "./write-answer.ts";
import { permissionAnswer, type PermissionAnswer } from "./permission-choices.ts";
import { APPLY, type AnswerOutcome, type BeforeDecision } from "@dipper/core";
import { wordsOf, type AllowedWrite, type CommandCall, type Ended } from "./allowed-work.ts";
import { answerText, checkAnswers } from "./questions.ts";
import type { Answer } from "../browser.ts";
import { messageEntry } from "./message-entry.ts";
import { startedByRoutine, whenBusyIn } from "./turn-entry.ts";
import { entryById } from "../content/transcript.ts";

const context = BACKGROUND_CONTEXT;

export async function initializeQuestions(tx: Tx, id: ConversationId): Promise<void> {
  await tx.doc(QuestionsDoc, id);
}

export async function retireQuestions(tx: Tx, id: ConversationId): Promise<void> {
  await tx.retireDoc(QuestionsDoc, id);
}

export async function questionSnapshot(
  api: DocumentReader,
  id: ConversationId,
  ctx: Context,
): Promise<Readonly<QuestionsState> | undefined> {
  return api.snapshot(QuestionsDoc, id, ctx);
}

export async function watchQuestions(
  harness: Harness,
  id: ConversationId,
  ctx: Context,
): Promise<DocumentWatch<QuestionsState> | undefined> {
  return harness.watchDoc(QuestionsDoc, id, ctx);
}

interface RunningWrite {
  readonly set: string;
  /** What the person was asked. Older conversations didn't keep it. */
  readonly question?: string;
}

/** The writes the person allowed that aren't over. */
const runningIn = ({ running = [] }: Pick<QuestionsState, "running">): RunningWrite[] =>
  running.map((each) => (typeof each === "string" ? { set: each } : each));

/** Whether the person let Dipper read from the host in this conversation. */
export async function hostAllowed(
  read: DocumentReader,
  id: ConversationId,
  host: string,
  ctx: Context,
): Promise<boolean> {
  const doc = await questionSnapshot(read, id, ctx);
  return doc?.hosts.includes(host) === true;
}

function alreadyOpen(open: OpenSet, next: OpenSet): boolean {
  if (open.id === next.id) {
    return true;
  }
  if (next.host !== undefined) {
    return open.host === next.host;
  }
  return (
    next.call !== undefined &&
    open.call?.command === next.call.command &&
    open.call.input === next.call.input
  );
}

export async function openQuestions(tx: Tx, id: ConversationId, set: OpenSet): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  if (doc.open.some((open) => alreadyOpen(open, set))) {
    return;
  }
  const taskId = (await tx.doc(LiveDoc, id)).run?.taskId;
  doc.open.push(taskId === undefined ? set : { ...set, taskId });
}

/**
 * Puts the AI summary into an open question, or takes away its place when there is none. What the
 * question asks, and the call kept with it, stay as they are. A question answered meanwhile is
 * left alone.
 */
export async function summarizeQuestion(
  tx: Tx,
  id: ConversationId,
  { set, summary }: { readonly set: string; readonly summary: string | undefined },
): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  const question = doc.open.find((open) => open.id === set)?.questions[0];
  if (question === undefined) {
    return;
  }
  if (summary === undefined) {
    delete question.summary;
  } else {
    question.summary = summary;
  }
}

export async function askedInRun(api: HookApi, ctx: Context): Promise<boolean> {
  const doc = await questionSnapshot(api, api.conversationId, ctx);
  return doc?.open.some((set) => set.taskId === api.taskId) ?? false;
}

/** Keep the form mounted for a retry until the answer (including any write result) is admitted. */
export function closedForChat(doc: QuestionsState): Record<string, string> {
  const pending = new Set(runningIn(doc).map(({ set }) => set));
  for (const { id } of doc.deliveries ?? []) {
    pending.add(id);
  }
  return Object.fromEntries(Object.entries(doc.closed).filter(([id]) => !pending.has(id)));
}

export async function waitingForAnswers(tx: Tx, id: ConversationId): Promise<boolean> {
  const doc = await tx.doc(QuestionsDoc, id);
  // A process may have stopped between Pi accepting an answer and our acknowledgement.
  for (const delivery of doc.deliveries ?? []) {
    if ((await tx.submissionByRequest(id, answerRequest(delivery.id))) === undefined) {
      return true;
    }
  }
  delete doc.deliveries;
  return doc.open.length > 0 || runningIn(doc).length > 0;
}

export async function resetQuestions(tx: Tx, id: ConversationId): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  doc.hosts = [];
  doc.ran = {};
  doc.closed = {};
}

export async function recordUnasked(
  tx: Tx,
  id: ConversationId,
  call: NonNullable<QuestionsState["unasked"]>[number],
): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  await tx.appendEntry(id, { kind: "dipper.unasked", data: call });
  doc.recentUnasked = [...(doc.recentUnasked ?? []), call].slice(-RECENT);
}

// Bound notification history even when a conversation never resets. A stale click on an
// older set still receives a closed response, without the name of the first respondent.
const RECENT = 128;
function recent<T>(events: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(events).slice(-RECENT));
}

/** The allowed writes that no process is making, asked as the agent opens (cut-off.ts). */
export async function cutOffIn(read: DocumentReader, id: ConversationId): Promise<RunningWrite[]> {
  const doc = await questionSnapshot(read, id, context);
  return doc === undefined ? [] : runningIn(doc);
}

/** Stops waiting for the writes that were cut off. */
export async function clearCutOff(conversation: Conversation): Promise<void> {
  await conversation.commit(async (tx) => {
    (await tx.doc(QuestionsDoc, conversation.id)).running = [];
  }, context);
}

/**
 * Closes the open questions, as a message in place of an answer does. An allowed write goes on.
 */
export async function declineQuestions(tx: Tx, id: ConversationId, by: string): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  for (const open of doc.open) {
    doc.closed[open.id] = by;
  }
  doc.closed = recent(doc.closed);
  doc.open = [];
  doc.pending = [];
  doc.settled = [];
}

type Refused = Extract<AnswerOutcome, { ok: false }>;

function recordOneShotHost(
  doc: Draft<QuestionsState>,
  open: OpenSet,
  permission: PermissionAnswer,
): void {
  if (open.kind === "host" && open.host !== undefined && permission.allowed) {
    doc.hosts.push(open.host);
  }
}

/** Closes the set, and keeps who did. */
function close(doc: Draft<QuestionsState>, set: string, by: string): void {
  doc.closed[set] = by;
  doc.closed = recent(doc.closed);
  doc.open = doc.open.filter(({ id }) => id !== set);
}

/** Keeps an answer for the chat: the words the model reads, and what the person sees. */
function keepAnswer(
  doc: Draft<QuestionsState>,
  words: string,
  { kind, questions }: Pick<OpenSet, "kind" | "questions">,
  answers: Answer[],
): void {
  doc.pending.push(words);
  doc.settled = [...(doc.settled ?? []), { kind, questions, answers }];
}

const askedOf = (write: AllowedWrite): AskedWrite => ({ ...write, question: wordsOf(write) });

/**
 * Settles one set of questions with checked answers, in the commit. An allowed host joins the
 * conversation's hosts.
 */
function settle(doc: Draft<QuestionsState>, by: string, open: OpenSet, answers: Answer[]): void {
  close(doc, open.id, by);
  recordOneShotHost(doc, open, permissionAnswer(answers));
  keepAnswer(doc, answerText(open.questions, answers), open, answers);
}

/** The calls a write set asks about: several for a code run's changes, else one. */
function callsOf(open: OpenSet): CommandCall[] {
  return open.kind === "write"
    ? (open.calls ?? (open.call === undefined ? [] : [open.call])).map((call) => ({ ...call }))
    : [];
}

/** What a person's answers say of a write that is open, or undefined when the set asks no write. */
export async function writeAnswered(
  read: DocumentReader,
  id: ConversationId,
  {
    set,
    answers,
  }: {
    readonly set: string;
    readonly answers: unknown;
  },
): Promise<
  | { problem: string }
  | { write: AllowedWrite; allowed: boolean; said: number | undefined }
  | undefined
> {
  const doc = await questionSnapshot(read, id, context);
  const open = structuredClone(doc?.open.find((each) => each.id === set));
  const calls = open === undefined ? [] : callsOf(open);
  if (open === undefined || calls.length === 0) {
    return undefined;
  }
  const checked = checkAnswers(open.questions, answers);
  if ("problem" in checked) {
    return checked;
  }
  return writeOf(open, { set, calls }, checked.answers);
}

const lastingCall = (call: CommandCall): CommandCall =>
  call.command === APPLY ? { ...call, lasting: true } : call;

/** The write, with what the person chose. */
function writeOf(open: OpenSet, about: Pick<AllowedWrite, "set" | "calls">, answers: Answer[]) {
  const permission = permissionAnswer(answers);
  const write = {
    ...about,
    calls: permission.untilCodeChanges ? about.calls.map(lastingCall) : about.calls,
    ...{ questions: open.questions, answers },
    ...(open.testRun === true && permission.wantsTestRun ? { testRun: true } : {}),
  };
  return { write, allowed: permission.allowed, said: open.said };
}

/**
 * Closes a write's question with the person's answer. An allowed one is then waited for, and a
 * refusal is the answer as it is. False when it was closed already.
 */
export async function closeWrite(
  tx: Tx,
  id: ConversationId,
  { write, by, allowed }: { write: AllowedWrite; by: string; allowed: boolean },
): Promise<false | { readonly draft: ReadyAnswers | undefined; readonly message: string }> {
  const doc = await tx.doc(QuestionsDoc, id);
  const open = doc.open.find((each) => each.id === write.set);
  if (open === undefined) {
    return false;
  }
  close(doc, open.id, by);
  if (allowed) {
    doc.running = [...(doc.running ?? []), { set: write.set, question: wordsOf(write) }];
  } else {
    const words = refusedAnswer(askedOf(write), permissionAnswer(write.answers).answers);
    keepAnswer(doc, words, open, write.answers);
  }
  const message = doc.pending.join(" ");
  return { draft: ready(doc, write.set), message };
}

type Delivery = NonNullable<QuestionsState["deliveries"]>[number];
const answerRequest = (id: string): string => `answers:${id}`;
/** Answers ready for the AI model, as the person's message. */
export interface ReadyAnswers {
  readonly set: string;
  readonly text: string;
  readonly entry: ReturnType<typeof messageEntry>;
}
function submission({ id, text, sets }: Delivery): ReadyAnswers {
  return { set: id, text, entry: messageEntry({ sets }) };
}

/** Keep the exact message until Pi acknowledges it. Build the entry while the draft is valid. */
function ready(doc: Draft<QuestionsState>, id: string): ReadyAnswers | undefined {
  if (doc.open.length > 0 || runningIn(doc).length > 0 || doc.pending.length === 0) {
    return undefined;
  }
  const delivery = { id, text: doc.pending.join(" "), sets: doc.settled ?? [] };
  doc.deliveries = [...(doc.deliveries ?? []), delivery];
  const draft = submission(delivery);
  doc.pending = [];
  doc.settled = [];
  return draft;
}

export async function submitAnswers(
  conversation: Conversation,
  { set, text, entry }: ReadyAnswers,
): Promise<void> {
  const requestId = answerRequest(set);
  await conversation.submit(
    { type: "input", requestId, content: text, whenBusy: await whenBusyIn(conversation), entry },
    context,
  );
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, conversation.id);
    doc.deliveries = (doc.deliveries ?? []).filter(({ id }) => id !== set);
  }, context);
}

/** The refusal for questions that aren't open: who answered them, when someone did. */
function closedMessage(doc: Draft<QuestionsState>, questionsId: string): Refused {
  const first = doc.closed[questionsId];
  const message =
    first === undefined ? "These questions are closed." : `Already answered by ${first}.`;
  return { ok: false, message, closed: true };
}

/** Each call's ID in `ran`: the set's own, or with its place when the set asked about several. */
const ranIds = ({ set, calls }: AllowedWrite): string[] =>
  calls.length === 1 ? [set] : calls.map((_call, index) => `${set}.${String(index + 1)}`);

function ranEntry(command: string, ended: Ended | undefined) {
  const outcome = ended === "unconfirmed" ? undefined : ended;
  return {
    command,
    ok: outcome?.ok ?? false,
    ...(outcome?.openedApp === undefined ? {} : { openedApp: outcome.openedApp }),
    ...(outcome?.openedConversation === undefined
      ? {}
      : { conversation: outcome.openedConversation }),
  };
}

/** How each of the write's calls went, by its ID in `ran`. */
const ranEntries = (write: AllowedWrite, ran: readonly Ended[]) =>
  Object.fromEntries(
    ranIds(write).map((id, index) => [id, ranEntry(write.calls[index]?.command ?? "", ran[index])]),
  );

/** Keeps how an allowed write went, as its answer, and gives the answers once they are ready. */
export async function finishWrite(
  conversation: Conversation,
  write: AllowedWrite,
  ran: readonly Ended[],
): Promise<ReadyAnswers | undefined> {
  return conversation.commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, conversation.id);
    doc.running = runningIn(doc).filter(({ set }) => set !== write.set);
    doc.ran = recent({ ...doc.ran, ...ranEntries(write, ran) });
    // Not kept as the question closed, since a message sent meanwhile clears what waits.
    const shown = { kind: "write", questions: write.questions } as const;
    keepAnswer(doc, allowedAnswer(askedOf(write), ran), shown, write.answers);
    return ready(doc, write.set);
  }, context);
}

type Settled =
  | Refused
  | {
      readonly ok: true;
      readonly draft: ReadyAnswers | undefined;
      readonly message: string;
    };

async function retryAnswer(
  tx: Tx,
  at: RunningIn,
  doc: Draft<QuestionsState>,
  id: string,
): Promise<Settled> {
  const delivery = doc.deliveries?.find((each) => each.id === id);
  if (
    delivery !== undefined &&
    (await tx.submissionByRequest(at.conversation, answerRequest(id))) === undefined
  ) {
    return { ok: true, draft: submission(delivery), message: delivery.text };
  }
  return closedMessage(doc, id);
}

/** Settles questions that no write waits on, such as which month, or reading from a web host. */
export async function settleQuestions(
  tx: Tx,
  at: RunningIn,
  { by }: { readonly by: string },
  answer: {
    readonly questionsId: string;
    readonly answers: unknown;
    readonly beforeDecision?: BeforeDecision | undefined;
  },
): Promise<Settled> {
  const doc = await tx.doc(QuestionsDoc, at.conversation);
  const { questionsId, answers } = answer;
  const open = doc.open.find((each) => each.id === questionsId);
  if (open === undefined) {
    return retryAnswer(tx, at, doc, questionsId);
  }
  const checked = checkAnswers(open.questions, answers);
  if ("problem" in checked) {
    return { ok: false, message: checked.problem };
  }
  if (open.kind === "host") {
    await answer.beforeDecision?.();
  }
  settle(doc, by, open, checked.answers);
  const message = doc.pending.join(" ");
  return { ok: true, draft: ready(doc, questionsId), message };
}

/**
 * Closes, without running anything, the questions about a write or a web page that a routine's own
 * turn left waiting. Only releases from before such a turn only read asked any, so this runs as the
 * agent opens.
 */
export async function closeRoutineQuestions(
  harness: Harness,
  ids: Iterable<ConversationId>,
): Promise<void> {
  for (const id of ids) {
    const doc = await questionSnapshot(harness, id, context);
    const waiting = doc?.open.filter(({ kind }) => kind !== "ask") ?? [];
    const conversation = waiting.length === 0 ? undefined : await harness.conversation(id, context);
    if (conversation === undefined) {
      continue;
    }
    for (const { id: set, said } of waiting) {
      const newest = said === undefined ? undefined : await entryById(conversation, said);
      if ((await startedByRoutine(conversation, newest?.id)) === true) {
        await conversation.commit(async (tx) => {
          close(await tx.doc(QuestionsDoc, id), set, "Dipper");
        }, context);
      }
    }
  }
}
