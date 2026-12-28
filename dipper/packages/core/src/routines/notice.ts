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

export async function routineNotice(
  store: RoutineStore,
  routine: StoredRoutine,
  run: RoutineRun,
  requestId: string,
  questionId?: string,
): Promise<void> {
  const { inbox } = store;
  if (inbox === undefined || run.outcome === "skipped") {
    return;
  }
  const readers = await readersOf(store, routine);
  const told = toldOf(readers, routine, run, questionId !== undefined);
  const question = run.outcome === "waiting";
  const text =
    run.error ?? run.summary ?? (question ? "Waiting for an answer" : "Your report is ready.");
  for (const reader of readers) {
    if (!told.includes(reader)) {
      await answeredQuietly(inbox, reader, requestId);
      continue;
    }
    await deliverNotice(inbox, {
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
        question,
        ...(questionId !== undefined ? { questionId } : {}),
      },
    });
  }
}
