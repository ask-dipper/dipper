// What a routine's run tells its owner, in Inbox or by email: its report or question, or nothing.
import { deliverNotice } from "../inbox/deliver.ts";
import type { InboxMessage } from "../inbox/schema.ts";
import type { InboxStore } from "../inbox/store.ts";
import { maskContacts } from "../privacy/mask.ts";
import { pathOf } from "../web/view.ts";
import type { RoutineRun, StoredRoutine } from "./schema.ts";
import type { RoutineEmail, RoutineStore } from "./store.ts";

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

/** Why an email didn't go out, as Inbox tells the owner under what the email would have said. */
const NOT_EMAILED = {
  noEmail: "Email isn't set up for this Dipper, so this is only in Inbox.",
  failed: "The email couldn't be sent, so this is only in Inbox.",
};

/** What an email says in place of words that may hold personal data. */
const WITHHELD: Readonly<Record<"waiting" | "failed" | "ready", string>> = {
  waiting: "It's waiting for your answer.",
  failed: "It ran into a problem.",
  ready: "Your report is ready.",
};

function withheld({ outcome, error }: RoutineRun): string {
  const kind = outcome === "waiting" ? "waiting" : error === null ? "ready" : "failed";
  return `${WITHHELD[kind]} Emails leave out the details, as your access includes customers' personal data.`;
}

/**
 * The email's words and a link to the routine. Personal data is never sent: a report for someone who
 * sees it may name customers anywhere, so theirs says only that it's there.
 */
async function emailText(
  { pagesUrl, seesPersonal }: RoutineEmail,
  { id, owner }: StoredRoutine,
  run: RoutineRun,
): Promise<string> {
  const words = (await seesPersonal(owner)) ? withheld(run) : maskContacts(noticeText(run));
  if (pagesUrl === undefined) {
    return words;
  }
  const label = run.outcome === "waiting" ? "Open the routine to answer" : "Open the routine";
  const link = new URL(pathOf({ page: "routines", routine: id }), pagesUrl).href;
  return `${words}\n\n${label}: ${link}`;
}

/** Sends the email. Gives why it didn't go out, if it didn't. */
async function sendEmail(
  { email, report }: RoutineStore,
  routine: StoredRoutine,
  run: RoutineRun,
): Promise<string | undefined> {
  if (email === undefined) {
    return NOT_EMAILED.noEmail;
  }
  try {
    const text = await emailText(email, routine, run);
    await email.send({ to: routine.owner, subject: routine.name, text, what: "a routine's email" });
    return undefined;
  } catch (error) {
    report?.(error);
    return NOT_EMAILED.failed;
  }
}

/** Sends by each channel chosen. What can't go by email goes to Inbox, which says so. */
async function deliverToOwner(
  store: RoutineStore,
  routine: StoredRoutine,
  run: RoutineRun,
  message: Pick<InboxMessage, "id" | "questionId">,
): Promise<void> {
  const channel = effectiveChannel(routine);
  const missed = channel === "inbox" ? undefined : await sendEmail(store, routine, run);
  const emailed = channel !== "inbox" && missed === undefined;
  if (store.inbox === undefined || (channel === "email" && emailed)) {
    return;
  }
  const text = missed === undefined ? noticeText(run) : `${noticeText(run)}\n\n${missed}`;
  const question = run.outcome === "waiting";
  try {
    await deliverNotice(store.inbox, {
      source: "routine",
      id: routine.id,
      subject: routine.name,
      owner: routine.owner,
      conversation: run.conversation ?? routine.conversation,
      message: { ...message, at: run.at, author: "Dipper", text, question },
    });
  } catch (error) {
    inboxMissed(store, emailed, error);
  }
}

/** Once the email is out, trying the run's end again would send it twice, so this only reports. */
function inboxMissed({ report }: RoutineStore, emailed: boolean, error: unknown): void {
  if (!emailed) {
    throw error;
  }
  report?.(error);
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
  if ((store.inbox === undefined && store.email === undefined) || run.outcome === "skipped") {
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
  await deliverToOwner(store, routine, run, {
    id: requestId,
    ...(questionId === undefined ? {} : { questionId }),
  });
}
