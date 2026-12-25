// What a routine's run leaves in its owner's inbox: its report or question, or nothing.
import { deliverNotice } from "../inbox/deliver.ts";
import type { InboxStore } from "../inbox/store.ts";
import type { RoutineRun, StoredRoutine } from "./schema.ts";

// Only the same question can be retired. A different run may already have posted news.
async function answeredQuietly(store: InboxStore, { id, owner }: StoredRoutine, requestId: string) {
  const old = await store.get(owner, `routine-${id}`);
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

export async function routineNotice(
  store: InboxStore,
  routine: StoredRoutine,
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
