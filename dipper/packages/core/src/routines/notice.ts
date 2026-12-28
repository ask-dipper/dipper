// What a routine's run leaves in Inbox: its report or question, or nothing. A person's routine tells
// its owner. For one the workspace owns, whatever needs someone goes to everyone who looks after it,
// and the first answer settles it for the others.
import { createHash } from "node:crypto";
import { isRoutineKey } from "../access/person.ts";
import { deliverNotice } from "../inbox/deliver.ts";
import type { InboxStore } from "../inbox/store.ts";
import type { RoutineRun, StoredRoutine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** Someone who hears of the routine, and what their thread about it is called. */
interface Reader {
  readonly person: string;
  readonly id: string;
}

/** The Inbox keeps one thread per ID, and shows it in the page's address, so it holds no email. */
const threadFor = (routine: string, person: string): string =>
  `${routine}-${createHash("sha256").update(person).digest("hex").slice(0, 16)}`;

async function readersOf(
  { managers }: RoutineStore,
  { id, owner }: StoredRoutine,
): Promise<Reader[]> {
  return isRoutineKey(owner)
    ? ((await managers?.(owner)) ?? []).map((person) => ({ person, id: threadFor(id, person) }))
    : [{ person: owner, id }];
}

/** An ordinary report goes to whoever handed the routine over, while they still look after it. */
function reportReaders(readers: Reader[], { workspace }: StoredRoutine): Reader[] {
  const giver = readers.filter(({ person }) => person === workspace?.by);
  return giver.length === 0 ? readers : giver;
}

// Only the same question can be retired. A different run may already have posted news.
async function answeredQuietly(store: InboxStore, { person, id }: Reader, requestId: string) {
  const old = await store.get(person, `routine-${id}`);
  const question = old?.messages.at(-1);
  if (!old || question?.id !== requestId || question.question !== true) {
    return;
  }
  const { unread, done, needsAnswer, ...thread } = old;
  const version = thread.version + 1;
  const { questionId, ...answered } = question;
  const messages = [{ ...answered, question: false, text: "Answered." }];
  await store.save({ ...thread, version, messages }, { retire: true });
}

/** Who this run has something to tell. */
function toldOf(readers: Reader[], routine: StoredRoutine, run: RoutineRun, asks: boolean) {
  // Waiting for a followed job is not a question. Retire any question that started
  // that job without reopening an earlier report or dropping the run's continuation.
  if (run.outcome === "quiet" || (run.outcome === "waiting" && !asks)) {
    return [];
  }
  return run.outcome === "ran" && run.error === null ? reportReaders(readers, routine) : readers;
}

async function sendEmail(
  store: RoutineStore,
  to: string,
  subject: string,
  text: string,
): Promise<void> {
  if (store.mail === undefined) {
    return;
  }
  try {
    await store.mail({ to, subject, text, what: "a routine's email" });
  } catch (error) {
    store.report?.(error);
  }
}

async function deliverToReader(
  store: RoutineStore,
  routine: StoredRoutine,
  reader: Reader,
  {
    channel,
    run,
    requestId,
    text,
    questionId,
  }: {
    readonly channel: "inbox" | "email" | "both";
    readonly run: RoutineRun;
    readonly requestId: string;
    readonly text: string;
    readonly questionId?: string | undefined;
  },
): Promise<void> {
  if (channel !== "email" && store.inbox !== undefined) {
    await deliverNotice(store.inbox, {
      source: "routine",
      id: reader.id,
      subject: routine.name,
      owner: reader.person,
      conversation: run.conversation ?? routine.conversation,
      message: {
        id: requestId,
        at: run.at,
        author: "Dipper",
        text,
        question: run.outcome === "waiting",
        ...(questionId !== undefined ? { questionId } : {}),
      },
    });
  }
  if (channel !== "inbox") {
    await sendEmail(store, reader.person, routine.name, text);
  }
}

const effectiveChannel = (routine: StoredRoutine) =>
  routine.channel ?? routine.check?.channel ?? "inbox";

const noticeText = (run: RoutineRun): string =>
  run.error ??
  run.summary ??
  (run.outcome === "waiting" ? "Waiting for an answer" : "Your report is ready.");

export async function routineNotice(
  store: RoutineStore,
  routine: StoredRoutine,
  run: RoutineRun,
  requestId: string,
  questionId?: string,
): Promise<void> {
  if ((store.inbox === undefined && store.mail === undefined) || run.outcome === "skipped") {
    return;
  }
  const channel = effectiveChannel(routine);
  const readers = await readersOf(store, routine);
  const told = toldOf(readers, routine, run, questionId !== undefined);
  const text = noticeText(run);
  for (const reader of readers) {
    if (!told.includes(reader)) {
      if (store.inbox !== undefined) {
        await answeredQuietly(store.inbox, reader, requestId);
      }
      continue;
    }
    await deliverToReader(store, routine, reader, { channel, run, requestId, text, questionId });
  }
}
