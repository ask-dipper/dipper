import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { callerOf, refusing } from "../tasks/open.ts";
import { answer, askAgain, runId } from "../kernel/runs.ts";
import { isAsking, type Run } from "../kernel/schema.ts";
import { advance as carryOn, questionOf } from "../kernel/steps.ts";
import { advance, changed, inboxOf, mine } from "./access.ts";
import type { InboxAnswer, InboxRequest } from "./content.ts";
import { asItStands } from "./progress.ts";
import { review } from "./requests.ts";
import type { InboxItem, InboxMessage } from "./schema.ts";
import { needsAnswerFrom, type ChangeWork } from "./store.ts";
import { openRun, requestKernel, shownOf, threadOf } from "./task.ts";

interface Open {
  readonly item: InboxItem;
  readonly message: InboxMessage;
  readonly request: InboxRequest;
}

async function openRequest(context: Context, input: InboxAnswer): Promise<Open> {
  const item = await mine(context, input.id);
  if (item.version !== input.version) {
    throw changed();
  }
  const message = item.messages[0];
  if (item.source !== "approval" || !message?.request || message.request.to !== personOf(context)) {
    throw new CommandError("forbidden", "Only the person named on this request can answer.");
  }
  const request = await asItStands(context.work, message.request);
  if (request.state !== "pending" && request.state !== "changed") {
    throw new CommandError("conflict", "This request already has an answer.");
  }
  return { item, message, request };
}

async function save(
  context: Context,
  { item, message }: Open,
  request: InboxRequest,
  changeWork?: ChangeWork,
) {
  const thread = advance(item, context);
  const messages = thread.messages.map((m) => (m.id === message.id ? { ...m, request } : m));
  if (!(await inboxOf(context).save({ ...thread, messages }, personOf(context), changeWork))) {
    throw changed();
  }
}

/** Says yes to exactly what the thread shows, and does it. A changed target is shown again. */
async function allow(context: Context, commands: Commands, open: Open): Promise<void> {
  const { item, request } = open;
  const k = requestKernel(context, commands);
  const person = findPerson(await readAccessFile(context.repoDir), personOf(context));
  const live = await review({ ...context, person }, commands, request, person);
  const id = runId(item.id);
  const needsReview = request.target !== live.target;
  const { result, ...asked } = request;
  const next: InboxRequest = needsReview
    ? {
        ...live,
        run: id,
        state: "changed",
        result: "The target changed. Review it again before allowing.",
      }
    : { ...asked, run: id, state: "allowed", answeredAt: context.now().toISOString() };
  await save(context, open, next, async (store = k.store) => {
    // If delivery stopped before the run was created, only the winning answer may reopen it.
    const locked = { ...k, store };
    const run = await store.read(id);
    const shown = shownOf(live);
    if (!run) {
      await openRun(locked, item.id, item.starter, live);
    } else if (run.question?.target !== live.target) {
      await askAgain(locked, id, shown);
    }
    if (!needsReview) {
      const { seen } = questionOf({ id, person: live.to }, shown);
      await refusing(answer(locked, callerOf(context), id, { yes: true, seen }));
    }
  });
  if (!needsReview) {
    await carryOn(k, id);
  }
}

/** The thread, no longer waiting for this run's answer, or undefined when it didn't. */
function answeredIn(item: InboxItem, run: Run): InboxMessage[] | undefined {
  const waits = item.messages.find(({ request }) => request?.run === run.id);
  if (waits?.request === undefined || !needsAnswerFrom([waits], waits.request.to)) {
    return undefined;
  }
  const request = { ...waits.request, state: "allowed" as const };
  return item.messages.map((m) => (m === waits ? { ...m, request } : m));
}

/**
 * Stops a thread asking when the request's own work was answered or cancelled by its id. What the
 * thread shows comes from the work, so this only takes it off the list of what waits.
 */
export async function noteAnswer(context: Context, run: Run | undefined): Promise<void> {
  const thread = threadOf(run?.origin ?? "");
  if (run === undefined || thread === undefined || isAsking(run)) {
    return;
  }
  const store = inboxOf(context);
  for (let saved = false; !saved;) {
    const item = await store.get(run.person, thread);
    const messages = item && answeredIn(item, run);
    if (!item || !messages) {
      return;
    }
    const next = { ...advance(item, context), messages, updatedAt: item.updatedAt };
    saved = await store.save(next, { preserve: true });
  }
}

async function decline(context: Context, commands: Commands, open: Open): Promise<void> {
  const k = requestKernel(context, commands);
  const run = await k.store.read(runId(open.message.id));
  const { result, ...asked } = open.request;
  const answeredAt = context.now().toISOString();
  const declined = { ...asked, state: "declined" as const, answeredAt };
  if (run === undefined) {
    // Delivery committed but the work never started. There is no decision line
    // to rely on, so reserve the audit action before closing the thread.
    await context.beforeEffect?.();
    return save(context, open, declined);
  }
  const seen = run.question?.seen ?? "";
  await save(context, open, declined, async (store = k.store) =>
    refusing(answer({ ...k, store }, callerOf(context), run.id, { yes: false, seen })),
  );
}

export async function answerRequest(
  context: Context,
  commands: Commands,
  input: InboxAnswer,
): Promise<InboxItem> {
  const open = await openRequest(context, input);
  if (input.decision === "decline") {
    await decline(context, commands, open);
  } else {
    await allow(context, commands, open);
  }
  return mine(context, input.id);
}
