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
import { interrupted, type RunningIn } from "./running.ts";
import {
  InfoDoc,
  type CommandCall,
  type OpenSet,
  type PendingGrant,
  type QuestionsState,
} from "./docs.ts";
import { allowedAnswer, refusedAnswer, type AskedWrite, type Ran } from "./write-answer.ts";
import { grantChosen, permissionAnswer, type PermissionAnswer } from "./permission-choices.ts";
import type { AnswerOutcome } from "@dipper/core";
import { answerText, checkAnswers } from "./questions.ts";
import type { Answer } from "../browser.ts";
import { messageEntry } from "./message-entry.ts";
import { dipperNote } from "../content/notes.ts";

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

/** The calls a write set asks about: several for a code run's changes, else one. */
const askedCalls = ({ calls, call }: OpenSet): readonly CommandCall[] =>
  calls ?? (call === undefined ? [] : [call]);

function alreadyOpen(open: OpenSet, next: OpenSet): boolean {
  if (open.id === next.id) {
    return true;
  }
  if (next.host !== undefined) {
    return open.host === next.host && open.routineGrant?.target === next.routineGrant?.target;
  }
  // A write is also open inside a batch that holds it.
  const asked = askedCalls(open);
  const calls = askedCalls(next);
  return (
    calls.length > 0 &&
    calls.every((call) =>
      asked.some(({ command, input }) => command === call.command && input === call.input),
    )
  );
}

export async function openQuestions(tx: Tx, id: ConversationId, set: OpenSet): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  const taskId = (await tx.doc(LiveDoc, id)).run?.taskId;
  const asking = taskId === undefined ? {} : { taskId };
  const already = doc.open.find((open) => alreadyOpen(open, set));
  if (already === undefined) {
    doc.open.push({ ...set, ...asking });
  } else {
    // The run that asks again waits for the answer too, so it stops.
    Object.assign(already, asking);
  }
}

export async function askedInRun(api: HookApi, ctx: Context): Promise<boolean> {
  const doc = await questionSnapshot(api, api.conversationId, ctx);
  return doc?.open.some((set) => set.taskId === api.taskId) ?? false;
}

/** Keep the form mounted for a retry until the answer (including any write result) is admitted. */
export function closedForChat(doc: QuestionsState): Record<string, string> {
  const pending = new Set(doc.running);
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
  return doc.open.length > 0 || (doc.running?.length ?? 0) > 0;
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

function settleCutOff(doc: Draft<QuestionsState>, at: RunningIn): string | undefined {
  const cut = interrupted(doc.running ?? [], at);
  if (cut !== undefined) {
    doc.running = cut.remaining;
  }
  return cut?.note;
}

function closeOpen(doc: Draft<QuestionsState>, by: string): void {
  for (const open of doc.open) {
    doc.closed[open.id] = by;
  }
  doc.closed = recent(doc.closed);
  doc.open = [];
}

/** The answers the closed questions held back, for the AI model to read after the new message. */
function heldBack(pending: readonly string[]): string {
  return pending.length === 0
    ? ""
    : `${dipperNote("The person gave these answers before they wrote this message:")}\n\n${pending.join("\n\n")}`;
}

/**
 * Closes the open questions, since a new message is the reply. Returns what the AI model has to
 * read after it: answers that waited for them, and a note about a write a stopped process cut off.
 */
export async function declineQuestions(tx: Tx, at: RunningIn, by: string): Promise<string> {
  const doc = await tx.doc(QuestionsDoc, at.conversation);
  closeOpen(doc, by);
  if ((doc.settled ?? []).length > 0) {
    // No message carries these answers, so the history keeps them in an entry of their own.
    await tx.appendEntry(at.conversation, messageEntry({ sets: doc.settled }));
  }
  const note = `${heldBack(doc.pending)}${settleCutOff(doc, at) ?? ""}`;
  doc.pending = [];
  doc.settled = [];
  doc.running = [];
  return note;
}

type Refused = Extract<AnswerOutcome, { ok: false }>;

/** A write the person just allowed, for Dipper to run: the set that asked, and what it asked. */
export interface Starting extends AskedWrite {
  readonly id: string;
  readonly testRun?: boolean | undefined;
}

function recordOneShotHost(
  doc: Draft<QuestionsState>,
  open: OpenSet,
  permission: PermissionAnswer,
  grant: PendingGrant | undefined,
): void {
  if (
    open.kind === "host" &&
    open.host !== undefined &&
    permission.allowed &&
    grant === undefined
  ) {
    doc.hosts.push(open.host);
  }
}

function startingWriteFor(
  open: OpenSet,
  calls: CommandCall[],
  permission: PermissionAnswer,
  grant: PendingGrant | undefined,
): Starting {
  const question = open.questions[0]?.question ?? "";
  const testRun = open.testRun === true && permission.wantsTestRun ? { testRun: true } : {};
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
  answers: Answer[],
  by: string,
): { readonly run?: Starting; readonly grant?: PendingGrant } {
  doc.closed[open.id] = by;
  doc.closed = recent(doc.closed);
  doc.open = doc.open.filter((each) => each.id !== open.id);
  const { kind, questions } = open;
  doc.settled = [...(doc.settled ?? []), { kind, questions, answers }];
  const permission = permissionAnswer(answers);
  const grant = grantChosen(open.routineGrant, permission.alwaysForRoutine);
  recordOneShotHost(doc, open, permission, grant);
  const calls = kind === "write" ? callsOf(open) : [];
  if (calls.length === 0) {
    doc.pending.push(answerText(questions, answers));
    return grant === undefined ? {} : { grant };
  }
  return settleWrite(doc, startingWriteFor(open, calls, permission, grant), permission);
}

/** The set's calls, copied out of the document, which can't be read once the commit ends. */
function callsOf(open: OpenSet): CommandCall[] {
  return askedCalls(open).map((call) => ({ ...call }));
}

/**
 * Settles the question about a write. A refusal is the answer as it is. An Allow marks the write
 * as running, in the commit that closed its question, so a second Allow finds nothing to run.
 */
function settleWrite(
  doc: Draft<QuestionsState>,
  asked: Starting,
  permission: PermissionAnswer,
): { readonly run?: Starting } {
  if (!permission.allowed) {
    doc.pending.push(refusedAnswer(asked, permission.answers));
    return {};
  }
  doc.running = [...(doc.running ?? []), asked.id];
  return { run: asked };
}

type Delivery = NonNullable<QuestionsState["deliveries"]>[number];
const answerRequest = (id: string): string => `answers:${id}`;
function submission({ id, text, sets }: Delivery) {
  return {
    type: "input" as const,
    requestId: answerRequest(id),
    content: text,
    entry: messageEntry({ sets }),
  };
}

/** Keep the exact message until Pi acknowledges it. Build the entry while the draft is valid. */
function ready(doc: Draft<QuestionsState>, id: string) {
  if (doc.open.length > 0 || (doc.running?.length ?? 0) > 0 || doc.pending.length === 0) {
    return undefined;
  }
  const delivery = { id, text: doc.pending.join(" "), sets: doc.settled ?? [] };
  doc.deliveries = [...(doc.deliveries ?? []), delivery];
  const draft = submission(delivery);
  doc.pending = [];
  doc.settled = [];
  return draft;
}

/** Closes the questions a run asked after the person's message, and returns answers they held back. */
export async function closeQuestions(
  tx: Tx,
  id: ConversationId,
  by: string,
): Promise<ReturnType<typeof ready>> {
  const doc = await tx.doc(QuestionsDoc, id);
  const last = doc.open.at(-1)?.id;
  closeOpen(doc, by);
  return last === undefined ? undefined : ready(doc, last);
}

export async function submitAnswers(
  conversation: Conversation,
  draft: ReturnType<typeof ready>,
): Promise<void> {
  if (draft === undefined) {
    return;
  }
  await conversation.submit(draft, context);
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, conversation.id);
    doc.deliveries = (doc.deliveries ?? []).filter(
      ({ id }) => answerRequest(id) !== draft.requestId,
    );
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
export async function finishWrite(
  conversation: Conversation,
  run: Starting,
  ran: readonly Ran[],
): Promise<ReturnType<typeof ready>> {
  return conversation.commit(async (tx) => {
    if ((await tx.doc(InfoDoc, conversation.id)).owner === "") {
      // Deleted while the write ran: an answer would start a run in it.
      return undefined;
    }
    const doc = await tx.doc(QuestionsDoc, conversation.id);
    doc.running = (doc.running ?? []).filter((id) => id !== run.id);
    const ranNow = { ...doc.ran };
    for (const [index, id] of ranIds(run).entries()) {
      ranNow[id] = ranEntry(run.calls[index]?.command ?? "", ran[index]);
    }
    doc.ran = recent(ranNow);
    doc.pending.push(allowedAnswer(run, ran));
    return ready(doc, run.id);
  }, context);
}

type Settled =
  | Refused
  | {
      readonly ok: true;
      readonly draft: ReturnType<typeof ready>;
      readonly run?: Starting;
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

async function saveGrant(
  grant: PendingGrant,
  onGrant: (grant: PendingGrant) => Promise<void>,
): Promise<void> {
  try {
    await onGrant(grant);
  } catch (cause) {
    throw new Error("Could not save permission. Dipper did not run the command.", { cause });
  }
}

export async function settleQuestions(
  tx: Tx,
  at: RunningIn,
  by: string,
  answer: {
    readonly questionsId: string;
    readonly answers: unknown;
    readonly onGrant?: ((grant: PendingGrant) => Promise<void>) | undefined;
  },
): Promise<Settled> {
  const doc = await tx.doc(QuestionsDoc, at.conversation);
  const { questionsId, answers, onGrant } = answer;
  const open = doc.open.find((each) => each.id === questionsId);
  if (open === undefined) {
    return retryAnswer(tx, at, doc, questionsId);
  }
  const checked = checkAnswers(open.questions, answers);
  if ("problem" in checked) {
    return { ok: false, message: checked.problem };
  }
  const cutOff = settleCutOff(doc, at);
  const outcome = settle(doc, open, checked.answers, by);
  // Saving a standing grant is idempotent. Failure aborts this commit, leaving the
  // card open and no running mark for a command that never started.
  const grant = outcome.grant ?? outcome.run?.grant;
  if (grant !== undefined && onGrant !== undefined) {
    await saveGrant(grant, onGrant);
  }
  if (cutOff !== undefined) {
    doc.pending.push(cutOff);
  }
  const message = doc.pending.join(" ");
  return {
    ok: true,
    draft: ready(doc, questionsId),
    message,
    ...(outcome.run === undefined ? {} : { run: outcome.run }),
  };
}
