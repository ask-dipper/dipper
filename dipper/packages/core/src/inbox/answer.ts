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
import { needsAnswerFrom } from "./store.ts";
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
  const message = item.messages.find((m) => m.id === input.message);
  if (!message?.request || message.request.to !== personOf(context)) {
    throw new CommandError("forbidden", "Only the person named on this request can answer.");
  }
  const request = await asItStands(context.work, message.request);
  if (request.state !== "pending" && request.state !== "changed") {
    throw new CommandError("conflict", "This request already has an answer.");
  }
  return { item, message, request };
}

async function save(context: Context, { item, message }: Open, request: InboxRequest) {
  const thread = advance(item, context);
  const messages = thread.messages.map((m) => (m.id === message.id ? { ...m, request } : m));
  if (!(await inboxOf(context).save({ ...thread, messages }, personOf(context)))) {
    throw changed();
  }
}

/** Opens a private chat about the question. It changes nothing, so the kernel has no part in it. */
async function investigate(
  context: Context,
  { id, message }: InboxAnswer,
  text: string,
): Promise<Pick<InboxRequest, "state" | "result" | "investigationConversation">> {
  const chats = context.conversations;
  if (!chats?.notice || chats.offReason()) {
    return { state: "failed", result: "Approved, but chat is unavailable." };
  }
  const owner = personOf(context);
  const conversation = await chats.notice(owner, {
    title: "Inbox investigation",
    requestId: message,
    thread: id,
    message,
    investigation: true,
    text,
  });
  await chats.send(owner, conversation, {
    text: "Please look into this request using the original thread. Ask me before changing anything or sharing your findings.",
  });
  return {
    state: "succeeded",
    result: "Started a private chat with Dipper.",
    investigationConversation: conversation,
  };
}

/** Says yes to exactly what the thread shows, and does it. A changed target is shown again. */
async function allow(context: Context, commands: Commands, open: Open): Promise<void> {
  const { item, request, message } = open;
  const k = requestKernel(context, commands);
  const person = findPerson(await readAccessFile(context.repoDir), personOf(context));
  const live = await review({ ...context, person }, commands, request, person);
  const id = await openRun(k, item.id, { ...message, request });
  const run = await k.store.read(id);
  if (run === undefined) {
    throw changed();
  }
  const shown = shownOf(live);
  if (run.question?.target !== live.target) {
    await askAgain(k, id, shown);
  }
  if (request.target !== live.target) {
    const result = "The target changed. Review it again before allowing.";
    await save(context, open, { ...live, run: id, state: "changed", result });
    return;
  }
  // The thread stops asking first. If Dipper stops here, the run still asks, and shows it.
  const { result, ...asked } = request;
  const answeredAt = context.now().toISOString();
  await save(context, open, { ...asked, run: id, state: "allowed", answeredAt });
  const { seen } = questionOf(run, shown);
  await refusing(answer(k, callerOf(context), id, { yes: true, seen }));
  await carryOn(k, id);
}

/**
 * Says yes to what a run that is already there asks, such as a workflow's step, once the thread has
 * shown exactly that.
 */
async function allowRun(context: Context, commands: Commands, open: Open, id: string) {
  const { message, request } = open;
  const k = requestKernel(context, commands);
  const run = await k.store.read(id);
  if (run === undefined || run.question === null || !isAsking(run)) {
    throw changed();
  }
  const { target, words, seen } = run.question;
  if (message.request?.target !== target) {
    await save(context, open, { ...request, state: "changed", description: words, target });
    return;
  }
  const { result, ...asked } = request;
  await save(context, open, {
    ...asked,
    state: "allowed",
    answeredAt: context.now().toISOString(),
  });
  await refusing(answer(k, callerOf(context), id, { yes: true, seen }));
  await carryOn(k, id);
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
  const thread = run && threadOf(run);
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
  const { result, ...asked } = open.request;
  const answeredAt = context.now().toISOString();
  await save(context, open, { ...asked, state: "declined", answeredAt });
  const k = requestKernel(context, commands);
  const run = await k.store.read(open.request.run ?? runId(open.message.id));
  if (run !== undefined && isAsking(run)) {
    const seen = run.question?.seen ?? "";
    await refusing(answer(k, callerOf(context), run.id, { yes: false, seen }));
  }
}

export async function answerRequest(
  context: Context,
  commands: Commands,
  input: InboxAnswer,
): Promise<InboxItem> {
  const open = await openRequest(context, input);
  const { investigation, commands: calls, run } = open.request;
  const answeredAt = context.now().toISOString();
  if (input.decision === "accept") {
    if (investigation === undefined || calls !== undefined) {
      throw new CommandError(
        "invalid_input",
        "Only questions can be taken on personally. Review the commands before allowing them.",
      );
    }
    await save(context, open, { ...open.request, state: "accepted", answeredAt });
  } else if (input.decision === "decline") {
    await decline(context, commands, open);
  } else if (calls === undefined && run !== undefined) {
    await allowRun(context, commands, open, run);
  } else if (investigation === undefined) {
    await allow(context, commands, open);
  } else {
    const started = await investigate(context, input, investigation);
    await save(context, open, { ...open.request, ...started, answeredAt });
  }
  return mine(context, input.id);
}
