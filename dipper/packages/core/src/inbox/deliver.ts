import { CommandError } from "../errors.ts";
import type { Routine, RoutineRun } from "../routines/schema.ts";
import type { InboxItem, InboxMessage, InboxThread } from "./schema.ts";
import type { InboxStore } from "./store.ts";

interface Notice {
  readonly source: "routine" | "alert";
  readonly id: string;
  readonly subject: string;
  readonly owner: string;
  readonly conversation?: string | null | undefined;
  readonly message: InboxMessage;
}

function noticeThread(notice: Notice, id: string, old: InboxItem | undefined): InboxThread {
  const { owner, message, source, subject } = notice;
  const conversation = notice.conversation ?? old?.conversation;
  return {
    id,
    source,
    subject,
    starter: owner,
    participants: [owner],
    updatedAt: message.at,
    version: (old?.version ?? 0) + 1,
    ...(conversation !== undefined ? { conversation } : {}),
    messages: source === "routine" ? [message] : [...(old?.messages ?? []), message],
  };
}

/** An alert keeps its notices together. A routine already has its history in chat. */
export async function deliverNotice(store: InboxStore, notice: Notice): Promise<void> {
  const { owner } = notice;
  const id = `${notice.source}-${notice.id}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const old = await store.get(owner, id);
    const thread = noticeThread(notice, id, old);
    const guard = notice.source === "routine" ? { routine: notice.id } : undefined;
    if (await store.save(thread, guard)) {
      return;
    }
  }
  throw new CommandError("conflict", "The inbox changed during delivery.");
}

// Only the same question can be retired. A different run may already have posted news.
async function answeredQuietly(store: InboxStore, { id, owner }: Routine, requestId: string) {
  const old = await store.get(owner, `routine-${id}`);
  const question = old?.messages.at(-1);
  if (!old || question?.id !== requestId || question.question !== true) {
    return;
  }
  const { unread, done, needsAnswer, ...thread } = old;
  const version = thread.version + 1;
  const { questionId, ...answered } = question;
  const messages = [{ ...answered, question: false, text: "Answered." }];
  await store.save({ ...thread, version, messages }, { routine: id, retire: true });
}

export async function routineNotice(
  store: InboxStore,
  routine: Routine,
  run: RoutineRun,
  requestId: string,
  questionId?: string,
): Promise<void> {
  if (run.outcome === "skipped") {
    return;
  }
  // Waiting for a followed job is not a question. Retire any question that started
  // that job without reopening an earlier report or dropping the run's continuation.
  if (run.outcome === "quiet" || (run.outcome === "waiting" && questionId === undefined)) {
    return answeredQuietly(store, routine, requestId);
  }
  const question = run.outcome === "waiting";
  const text =
    run.error ?? run.summary ?? (question ? "Waiting for an answer" : "Your report is ready.");
  await deliverNotice(store, {
    source: "routine",
    id: routine.id,
    subject: routine.name,
    owner: routine.owner,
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
