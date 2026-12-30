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
import {
  InfoDoc,
  without,
  type AnsweringState,
  type OpenSet,
  type QuestionsState,
} from "./docs.ts";
import { dipperNote } from "../content/notes.ts";
import { allowedAnswer, refusedAnswer, type AskedWrite } from "./write-answer.ts";
import { grantChosen, permissionAnswer, type PermissionAnswer } from "./permission-choices.ts";
import {
  APPLY,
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
import { sentBy } from "../sections/people.ts";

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

/** Every write someone allowed that isn't over. */
const allRunning = (doc: QuestionsState): string[] =>
  [doc, ...Object.values(doc.others ?? {})].flatMap(({ running = [] }) => running);

/** Whether the question is this person's to answer: they sent the turn that asked it. */
const isFor = (open: Pick<OpenSet, "by">, person: string, owner: string): boolean =>
  (open.by ?? owner) === person;

/** The document, with one person's own part of it. */
interface Mine {
  readonly doc: Draft<QuestionsState>;
  readonly by: string;
  readonly owner: string;
  readonly own: Draft<AnsweringState>;
  /** Who gave the answer, where it stands for a routine they look after. */
  readonly approver?: string | undefined;
}

/** Answers wait and go out one person at a time, so nobody's ride along in another's turn. */
async function mine(tx: Tx, id: ConversationId, by: string): Promise<Mine> {
  const doc = await tx.doc(QuestionsDoc, id);
  const { owner } = await tx.doc(InfoDoc, id);
  if (by === owner) {
    return { doc, by, owner, own: doc };
  }
  doc.others ??= {};
  doc.others[by] ??= { pending: [], hosts: [] };
  return { doc, by, owner, own: doc.others[by] };
}

/** Whether the person let Dipper read from the host in this conversation. */
export async function hostAllowed(
  read: DocumentReader,
  id: ConversationId,
  { by, host }: { readonly by: string; readonly host: string },
  ctx: Context,
): Promise<boolean> {
  const doc = await questionSnapshot(read, id, ctx);
  const info = await read.snapshot(InfoDoc, id, ctx);
  const own = info?.owner === by ? doc : doc?.others?.[by];
  return own?.hosts.includes(host) === true;
}

/** Every call of the conversation, in place of one call's name. */
const ANY_LONGER = "*";

/** Whether the person let this call go past a usual limit. One allowed once is then used up. */
export async function takeLonger(
  tx: Tx,
  id: ConversationId,
  { by, call }: { readonly by: string; readonly call: string },
): Promise<boolean> {
  const { own } = await mine(tx, id, by);
  const allowed = own.longer ?? [];
  if (allowed.includes(ANY_LONGER)) {
    return true;
  }
  if (!allowed.includes(call)) {
    return false;
  }
  own.longer = allowed.filter((each) => each !== call);
  return true;
}

function alreadyOpen(open: OpenSet, next: OpenSet): boolean {
  if (open.id === next.id) {
    return true;
  }
  if (next.host !== undefined) {
    return open.host === next.host && open.routineGrant?.target === next.routineGrant?.target;
  }
  if (next.longer !== undefined) {
    return open.longer === next.longer;
  }
  return (
    next.call !== undefined &&
    open.call?.command === next.call.command &&
    open.call.input === next.call.input
  );
}

/** A set as it is asked, which always says whose turn asks. */
type AskedSet = OpenSet & { readonly by: string };

export async function openQuestions(tx: Tx, id: ConversationId, set: AskedSet): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  const { owner } = await tx.doc(InfoDoc, id);
  if (doc.open.some((open) => isFor(open, set.by, owner) && alreadyOpen(open, set))) {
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
  const pending = new Set(allRunning(doc));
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
  return doc.open.length > 0 || allRunning(doc).length > 0;
}

export async function resetQuestions(tx: Tx, id: ConversationId): Promise<void> {
  const doc = await tx.doc(QuestionsDoc, id);
  doc.hosts = [];
  doc.longer = [];
  for (const own of Object.values(doc.others ?? {})) {
    own.hosts = [];
    own.longer = [];
  }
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
function settleLost({ own }: Mine, lost: readonly string[]): string | undefined {
  const running = own.running ?? [];
  const cutOff = running.filter((id) => lost.includes(id));
  if (cutOff.length === 0) {
    return undefined;
  }
  own.running = running.filter((id) => !lost.includes(id));
  return cutOffNote(cutOff);
}

/**
 * Closes the person's open questions, as a message in place of an answer does. An allowed write goes
 * on, and so do questions that others' turns asked.
 */
export async function declineQuestions(
  tx: Tx,
  id: ConversationId,
  by: string,
  lost: readonly string[],
): Promise<string> {
  const at = await mine(tx, id, by);
  const { doc, own, owner } = at;
  for (const open of doc.open) {
    if (isFor(open, by, owner)) {
      doc.closed[open.id] = by;
    }
  }
  doc.closed = recent(doc.closed);
  doc.open = doc.open.filter((open) => !isFor(open, by, owner));
  own.pending = [];
  own.settled = [];
  return settleLost(at, lost) ?? "";
}

/** Closes what only this person could answer, and forgets what they allowed, as they lose access. */
export async function dropAnswerer(tx: Tx, id: ConversationId, person: string): Promise<void> {
  const { doc, owner } = await mine(tx, id, person);
  for (const open of doc.open.filter((each) => isFor(each, person, owner))) {
    close(doc, open.id, person);
  }
  if (person !== owner) {
    doc.others = without(doc.others ?? {}, person);
  }
  doc.deliveries = (doc.deliveries ?? []).filter((each) => !isFor(each, person, owner));
}

/** The answers that wait to be sent as this set's, or undefined once they are. */
export async function deliveryOf(
  read: DocumentReader,
  id: ConversationId,
  set: string,
): Promise<ReadyAnswers | undefined> {
  const doc = await questionSnapshot(read, id, context);
  const kept = doc?.deliveries?.find((each) => each.id === set);
  const owner = (await read.snapshot(InfoDoc, id, context))?.owner ?? "";
  return kept === undefined
    ? undefined
    : submission(structuredClone({ ...kept, sets: [...kept.sets] }), kept.by ?? owner);
}

type Refused = Extract<AnswerOutcome, { ok: false }>;

/** Keeps what an answer allows here, unless a routine's grant says it for every run. */
function recordAllowed(
  { own }: Mine,
  open: OpenSet,
  permission: PermissionAnswer,
  grant: PendingGrant | undefined,
): void {
  if (!permission.allowed || grant !== undefined) {
    return;
  }
  if (open.kind === "host" && open.host !== undefined) {
    own.hosts.push(open.host);
  }
  if (open.kind === "limit" && open.longer !== undefined) {
    const allowed = permission.forConversation ? ANY_LONGER : open.longer;
    own.longer = [...new Set([...(own.longer ?? []), allowed])];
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
  { own }: Mine,
  words: string,
  { kind, questions }: Pick<OpenSet, "kind" | "questions">,
  answers: Answer[],
): void {
  own.pending.push(words);
  own.settled = [...(own.settled ?? []), { kind, questions, answers }];
}

const askedOf = (write: AllowedWrite): AskedWrite => ({ ...write, question: wordsOf(write) });

/**
 * Settles one set of questions with checked answers, in the commit. An allowed host or longer call
 * is kept with the conversation unless scoped as a permanent routine grant.
 */
function settle(at: Mine, open: OpenSet, answers: Answer[]): PendingGrant | undefined {
  close(at.doc, open.id, at.approver ?? at.by);
  const permission = permissionAnswer(answers);
  const grant =
    open.kind === "ask" ? undefined : grantChosen(open.routineGrant, permission.alwaysForRoutine);
  recordAllowed(at, open, permission, grant);
  keepAnswer(at, answerText(open.questions, answers), open, answers);
  return grant;
}

/** The calls a write set asks about: several for a code run's changes, else one. */
function callsOf(open: OpenSet): CommandCall[] {
  return open.kind === "write"
    ? (open.calls ?? (open.call === undefined ? [] : [open.call])).map((call) => ({ ...call }))
    : [];
}

/** Whose turn asked the set, or undefined once it isn't open. */
export async function askerOf(
  read: DocumentReader,
  id: ConversationId,
  set: string,
): Promise<string | undefined> {
  const open = (await questionSnapshot(read, id, context))?.open.find((each) => each.id === set);
  return open === undefined
    ? undefined
    : (open.by ?? (await read.snapshot(InfoDoc, id, context))?.owner);
}

/** Why someone else can't answer. An allowed change runs with the access of the turn that asked. */
const notYours = ({ by }: Pick<OpenSet, "by">, owner: string): string =>
  `Only ${by ?? owner} can answer this, since their message led to it.`;

/** What a person's answers say of a write that is open, or undefined when the set asks no write. */
export async function writeAnswered(
  read: DocumentReader,
  id: ConversationId,
  {
    set,
    answers,
    by,
    approver,
  }: {
    readonly set: string;
    readonly answers: unknown;
    readonly by: string;
    readonly approver?: string | undefined;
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
  const owner = (await read.snapshot(InfoDoc, id, context))?.owner ?? "";
  if (!isFor(open, by, owner)) {
    return { problem: notYours(open, owner) };
  }
  const checked = checkAnswers(open.questions, answers);
  if ("problem" in checked) {
    return checked;
  }
  const about = { conversation: String(id), owner: by, set, calls };
  return writeOf(open, approver === undefined ? about : { ...about, approver }, checked.answers);
}

const lastingCall = (call: CommandCall): CommandCall =>
  call.command === APPLY ? { ...call, lasting: true } : call;

/** The write as the kernel keeps it, with what the person chose. */
function writeOf(
  open: OpenSet,
  about: Pick<AllowedWrite, "conversation" | "owner" | "approver" | "set" | "calls">,
  answers: Answer[],
) {
  const permission = permissionAnswer(answers);
  const grant = grantChosen(open.routineGrant, permission.alwaysForRoutine);
  const write = {
    ...about,
    calls: permission.untilCodeChanges ? about.calls.map(lastingCall) : about.calls,
    ...{ questions: open.questions, answers },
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
): Promise<false | { readonly draft: ReadyAnswers | undefined; readonly message: string }> {
  const at = { ...(await mine(tx, id, by)), approver: write.approver };
  const { doc, own } = at;
  const open = doc.open.find((each) => each.id === write.set);
  if (open === undefined) {
    return false;
  }
  const cutOff = settleLost(at, lost);
  close(doc, open.id, write.approver ?? by);
  if (allowed) {
    own.running = [...(own.running ?? []), write.set];
  } else {
    const words = refusedAnswer(askedOf(write), permissionAnswer(write.answers).answers);
    keepAnswer(at, words, open, write.answers);
  }
  if (cutOff !== undefined) {
    own.pending.push(cutOff);
  }
  const message = own.pending.join(" ");
  return { draft: ready(at, write.set), message };
}

type Delivery = NonNullable<QuestionsState["deliveries"]>[number];
const answerRequest = (id: string): string => `answers:${id}`;
/** Answers ready for the AI model, as the message of whoever gave them. */
export interface ReadyAnswers {
  readonly set: string;
  readonly by: string;
  readonly text: string;
  readonly entry: ReturnType<typeof messageEntry>;
}
function submission({ id, text, sets, approver }: Delivery, by: string): ReadyAnswers {
  return { set: id, by, text, entry: messageEntry({ by, sets, approver }) };
}

/** Keep the exact message until Pi acknowledges it. Build the entry while the draft is valid. */
function ready({ doc, own, by, owner, approver }: Mine, id: string): ReadyAnswers | undefined {
  const asked = doc.open.some((open) => isFor(open, by, owner));
  if (asked || (own.running?.length ?? 0) > 0 || own.pending.length === 0) {
    return undefined;
  }
  const delivery = {
    ...{ id, by, text: own.pending.join(" "), sets: own.settled ?? [] },
    ...(approver === undefined ? {} : { approver }),
  };
  doc.deliveries = [...(doc.deliveries ?? []), delivery];
  const draft = submission(delivery, by);
  own.pending = [];
  own.settled = [];
  return draft;
}

export async function submitAnswers(
  conversation: Conversation,
  { set, by, text, entry }: ReadyAnswers,
): Promise<void> {
  const info = await conversation.commit(async (tx) => {
    const { shared } = await tx.doc(InfoDoc, conversation.id);
    return { shared };
  }, context);
  const requestId = answerRequest(set);
  const content = info.shared === true ? `${text}${dipperNote(sentBy(by))}` : text;
  await conversation.submit(
    { type: "input", requestId, content, whenBusy: "steer", entry },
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

function ranEntry(command: string, by: string, ended: Ended | undefined) {
  const outcome = ended && !("why" in ended) ? ended : undefined;
  return {
    command,
    by,
    ok: outcome?.ok ?? false,
    ...(outcome?.openedApp === undefined ? {} : { openedApp: outcome.openedApp }),
    ...(outcome?.openedConversation === undefined
      ? {}
      : { conversation: outcome.openedConversation }),
  };
}

/** How each of the write's calls went, by its ID in `ran`. */
const ranEntries = (write: AllowedWrite, by: string, ran: readonly Ended[]) =>
  Object.fromEntries(
    ranIds(write).map((id, index) => [
      id,
      ranEntry(write.calls[index]?.command ?? "", by, ran[index]),
    ]),
  );

/**
 * Keeps how an allowed write went, as its answer, and gives the answers once they are ready. The
 * kernel may say it again after a restart, so a write that was kept already gives the same ones.
 */
export async function finishWrite(
  conversation: Conversation,
  by: string,
  write: AllowedWrite,
  ran: readonly Ended[],
): Promise<ReadyAnswers | undefined> {
  return conversation.commit(async (tx) => {
    const at = { ...(await mine(tx, conversation.id, by)), approver: write.approver };
    const { doc, own } = at;
    const answerer = write.approver ?? by;
    const open = doc.open.find((each) => each.id === write.set);
    // Dipper stopped after the kernel had the yes and before the chat closed the question.
    if (open !== undefined) {
      close(doc, open.id, answerer);
    } else if (own.running?.includes(write.set) !== true) {
      const kept = doc.deliveries?.find(({ id }) => id === write.set);
      return kept === undefined ? undefined : submission(kept, by);
    }
    own.running = (own.running ?? []).filter((id) => id !== write.set);
    doc.ran = recent({ ...doc.ran, ...ranEntries(write, answerer, ran) });
    // Not kept as the question closed, since a message sent meanwhile clears what waits.
    const shown = { kind: "write", questions: write.questions } as const;
    keepAnswer(at, allowedAnswer(askedOf(write), ran), shown, write.answers);
    return ready(at, write.set);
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
  { doc, by, owner }: Mine,
  id: string,
): Promise<Settled> {
  const delivery = doc.deliveries?.find((each) => each.id === id);
  if (
    delivery !== undefined &&
    isFor(delivery, by, owner) &&
    (await tx.submissionByRequest(at.conversation, answerRequest(id))) === undefined
  ) {
    return { ok: true, draft: submission(delivery, by), message: delivery.text };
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
  { by, approver }: { readonly by: string; readonly approver?: string | undefined },
  answer: {
    readonly questionsId: string;
    readonly answers: unknown;
    readonly lost: readonly string[];
    readonly beforeDecision?: BeforeDecision | undefined;
    readonly onGrant?: ((grant: PendingGrant) => Promise<void>) | undefined;
  },
): Promise<Settled> {
  const person = { ...(await mine(tx, at.conversation, by)), approver };
  const { doc, own, owner } = person;
  const { questionsId, answers, lost, onGrant } = answer;
  const open = doc.open.find((each) => each.id === questionsId);
  if (open === undefined) {
    return retryAnswer(tx, at, person, questionsId);
  }
  if (!isFor(open, by, owner)) {
    return { ok: false, message: notYours(open, owner) };
  }
  const checked = checkAnswers(open.questions, answers);
  if ("problem" in checked) {
    return { ok: false, message: checked.problem };
  }
  if (open.kind === "host" || open.kind === "limit") {
    await answer.beforeDecision?.(open.kind);
  }
  const cutOff = settleLost(person, lost);
  // Saving a standing grant is idempotent. Failure aborts this commit, leaving the card open.
  const grant = settle(person, open, checked.answers);
  if (grant !== undefined && onGrant !== undefined) {
    await saveGrant(grant, onGrant);
  }
  if (cutOff !== undefined) {
    own.pending.push(cutOff);
  }
  const message = own.pending.join(" ");
  return { ok: true, draft: ready(person, questionsId), message };
}

/** The allowed writes the chat waits for that nothing will finish, as those who keep them say. */
export async function lostWrites(
  read: DocumentReader,
  id: ConversationId,
  approvals: Pick<Approvals, "lost"> | undefined,
): Promise<string[]> {
  const doc = await questionSnapshot(read, id, context);
  const running = doc === undefined ? [] : allRunning(doc);
  return approvals === undefined || running.length === 0 ? [] : approvals.lost(String(id), running);
}
