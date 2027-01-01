// What a routine's run leaves in Inbox for its owner: its report or question, or nothing.
import { deliverNotice } from "../inbox/deliver.ts";
import type { InboxStore } from "../inbox/store.ts";
import type { RoutineRun, StoredRoutine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

// Only the same question can be retired. A different run may already have posted news.
async function answeredQuietly(
  store: InboxStore,
  { owner: person, id }: StoredRoutine,
  requestId: string,
) {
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

async function deliverToOwner(
  store: RoutineStore,
  routine: StoredRoutine,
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
      id: routine.id,
      subject: routine.name,
      owner: routine.owner,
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
    await sendEmail(store, routine.owner, routine.name, text);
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
  // Waiting for a followed job is not a question. Retire any question that started
  // that job without reopening an earlier report or dropping the run's continuation.
  if (run.outcome === "quiet" || (run.outcome === "waiting" && questionId === undefined)) {
    if (store.inbox !== undefined) {
      await answeredQuietly(store.inbox, routine, requestId);
    }
    return;
  }
  const channel = effectiveChannel(routine);
  const text = noticeText(run);
  await deliverToOwner(store, routine, { channel, run, requestId, text, questionId });
}
