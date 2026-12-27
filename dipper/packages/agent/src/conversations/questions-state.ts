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
import { dipperNote } from "../content/notes.ts";
import { allowedAnswer, refusedAnswer, type AskedWrite } from "./write-answer.ts";
import { grantChosen, permissionAnswer, type PermissionAnswer } from "./permission-choices.ts";
import {
  wordsOf,
  type AllowedWrite,
  type AnswerOutcome,
  type Approvals,
  type BeforeDecision,
  type CommandCall,
  type PendingGrant,
  type Ended,
} from "@dipper/core";
import { answerText, checkAnswers } from "./questions.ts";
import type { Answer } from "../browser.ts";
import { messageEntry } from "./message-entry.ts";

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

function alreadyOpen(open: OpenSet, next: OpenSet): boolean {
  if (open.id === next.id) {
    return true;
  }
  if (next.host !== undefined) {
    return open.host === next.host && open.routineGrant?.target === next.routineGrant?.target;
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

/** What the AI model is told of writes that nothing will finish, after the person's words. */
function cutOffNote(sets: readonly string[]): string {
  return dipperNote(
    `Dipper stopped while it was running what the person allowed in ${sets.join(", ")}, so it may or may not have taken effect. Don't run it again: check what it changed, and tell the person what you find before you ask to run it again.`,
  );
}

/** Stops waiting for the writes that nothing will finish, and says so. */
function settleLost(doc: Draft<QuestionsState>, lost: readonly string[]): string | undefined {
  const running = doc.running ?? [];
  const cutOff = running.filter((id) => lost.includes(id));
  if (cutOff.length === 0) {
    return undefined;
  }
  doc.running = running.filter((id) => !lost.includes(id));
  return cutOffNote(cutOff);
}

/** Closes every open question, as a message in place of an answer does. An allowed write goes on. */
export async function declineQuestions(
  tx: Tx,
  id: ConversationId,
  by: string,
  lost: readonly string[],
): Promise<string> {
  const doc = await tx.doc(QuestionsDoc, id);
  for (const open of doc.open) {
    doc.closed[open.id] = by;
  }
  doc.closed = recent(doc.closed);
  doc.open = [];
  doc.pending = [];
  doc.settled = [];
  return settleLost(doc, lost) ?? "";
}

type Refused = Extract<AnswerOutcome, { ok: false }>;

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
 * conversation's hosts unless scoped as a permanent routine grant.
 */
function settle(
  doc: Draft<QuestionsState>,
  open: OpenSet,
  answers: Answer[],
  by: string,
): PendingGrant | undefined {
  close(doc, open.id, by);
  const permission = permissionAnswer(answers);
  const grant =
    open.kind === "host" ? grantChosen(open.routineGrant, permission.alwaysForRoutine) : undefined;
  recordOneShotHost(doc, open, permission, grant);
  keepAnswer(doc, answerText(open.questions, answers), open, answers);
  return grant;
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
  { set, answers, by }: { readonly set: string; readonly answers: unknown; readonly by: string },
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
  const permission = permissionAnswer(checked.answers);
  const grant = grantChosen(open.routineGrant, permission.alwaysForRoutine);
  const write = {
    ...{ conversation: String(id), owner: by, set, calls },
    ...{ questions: open.questions, answers: checked.answers },
    ...(open.testRun === true && permission.wantsTestRun ? { testRun: true } : {}),
    ...(grant === undefined ? {} : { grant }),
  };
  return { write, allowed: permission.allowed, said: open.said };
}

/**
 * Closes a write's question once the kernel has the answer. An allowed one is then waited for, and
 * a refusal is the answer as it is. False when it was closed already.
 */
export async function closeWrite(
  tx: Tx,
  id: ConversationId,
  { write, by, allowed }: { write: AllowedWrite; by: string; allowed: boolean },
  lost: readonly string[],
): Promise<false | { readonly draft: ReturnType<typeof ready>; readonly message: string }> {
  const doc = await tx.doc(QuestionsDoc, id);
  const open = doc.open.find((each) => each.id === write.set);
  if (open === undefined) {
    return false;
  }
  const cutOff = settleLost(doc, lost);
  close(doc, open.id, by);
  if (allowed) {
    doc.running = [...(doc.running ?? []), write.set];
  } else {
    const words = refusedAnswer(askedOf(write), permissionAnswer(write.answers).answers);
    keepAnswer(doc, words, open, write.answers);
  }
  if (cutOff !== undefined) {
    doc.pending.push(cutOff);
  }
  const message = doc.pending.join(" ");
  return { draft: ready(doc, write.set), message };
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
const ranIds = ({ set, calls }: AllowedWrite): string[] =>
  calls.length === 1 ? [set] : calls.map((_call, index) => `${set}.${String(index + 1)}`);

function ranEntry(command: string, ended: Ended | undefined) {
  const outcome = ended && !("why" in ended) ? ended : undefined;
  return {
    command,
    ok: outcome?.ok ?? false,
    ...(outcome?.openedApp === undefined ? {} : { openedApp: outcome.openedApp }),
    ...(outcome?.openedConversation === undefined
      ? {}
      : { conversation: outcome.openedConversation }),
  };
}

/**
 * Keeps how an allowed write went, as its answer, and gives the answers once they are ready. The
 * kernel may say it again after a restart, so a write that was kept already gives the same ones.
 */
export async function finishWrite(
  conversation: Conversation,
  by: string,
  write: AllowedWrite,
  ran: readonly Ended[],
): Promise<ReturnType<typeof ready>> {
  return conversation.commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, conversation.id);
    const open = doc.open.find((each) => each.id === write.set);
    // Dipper stopped after the kernel had the yes and before the chat closed the question.
    if (open !== undefined) {
      close(doc, open.id, by);
    } else if (doc.running?.includes(write.set) !== true) {
      const kept = doc.deliveries?.find(({ id }) => id === write.set);
      return kept === undefined ? undefined : submission(kept);
    }
    doc.running = (doc.running ?? []).filter((id) => id !== write.set);
    const ranNow = { ...doc.ran };
    for (const [index, id] of ranIds(write).entries()) {
      ranNow[id] = ranEntry(write.calls[index]?.command ?? "", ran[index]);
    }
    doc.ran = recent(ranNow);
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
      readonly draft: ReturnType<typeof ready>;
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

export async function saveGrant(
  grant: PendingGrant,
  onGrant: (grant: PendingGrant) => Promise<void>,
): Promise<void> {
  try {
    await onGrant(grant);
  } catch (cause) {
    throw new Error("Could not save permission. Dipper did not run the command.", { cause });
  }
}

/** Settles questions that no write waits on, such as which month, or reading from a web host. */
export async function settleQuestions(
  tx: Tx,
  at: RunningIn,
  by: string,
  answer: {
    readonly questionsId: string;
    readonly answers: unknown;
    readonly lost: readonly string[];
    readonly beforeDecision?: BeforeDecision | undefined;
    readonly onGrant?: ((grant: PendingGrant) => Promise<void>) | undefined;
  },
): Promise<Settled> {
  const doc = await tx.doc(QuestionsDoc, at.conversation);
  const { questionsId, answers, lost, onGrant } = answer;
  const open = doc.open.find((each) => each.id === questionsId);
  if (open === undefined) {
    return retryAnswer(tx, at, doc, questionsId);
  }
  const checked = checkAnswers(open.questions, answers);
  if ("problem" in checked) {
    return { ok: false, message: checked.problem };
  }
  if (open.kind === "host") {
    await answer.beforeDecision?.("host");
  }
  const cutOff = settleLost(doc, lost);
  // Saving a standing grant is idempotent. Failure aborts this commit, leaving the card open.
  const grant = settle(doc, open, checked.answers, by);
  if (grant !== undefined && onGrant !== undefined) {
    await saveGrant(grant, onGrant);
  }
  if (cutOff !== undefined) {
    doc.pending.push(cutOff);
  }
  const message = doc.pending.join(" ");
  return { ok: true, draft: ready(doc, questionsId), message };
}

/** The allowed writes the chat waits for that nothing will finish, as those who keep them say. */
export async function lostWrites(
  read: DocumentReader,
  id: ConversationId,
  approvals: Pick<Approvals, "lost"> | undefined,
): Promise<string[]> {
  const doc = await questionSnapshot(read, id, context);
  const running = [...(doc?.running ?? [])];
  return approvals === undefined || running.length === 0 ? [] : approvals.lost(String(id), running);
}
