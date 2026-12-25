// The task a yes to an Inbox request allows: its exact commands, in order, as the person who said
// yes. It does one command a step and keeps how far it got, so an interruption says which one is in
// doubt and the rest never run.
import Type from "typebox";
import { Value } from "typebox/value";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personOf } from "../access/person.ts";
import type { Commands, Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { fieldsOf } from "../json.ts";
import { strict } from "../strict.ts";
import { openWork, refusing } from "../tasks/open.ts";
import type { Run } from "../kernel/schema.ts";
import { runId, start } from "../kernel/runs.ts";
import { defineTask, Later, Refused, type Kernel, type Shown, type Task } from "../kernel/types.ts";
import { InboxCall, type InboxRequest } from "./content.ts";
import { eligible, review } from "./requests.ts";
import type { InboxMessage } from "./schema.ts";

const REQUEST_TASK = "command:in_order";

const Commanded = Type.Object(
  { commands: Type.Array(InboxCall, { minItems: 1, maxItems: 12 }) },
  strict,
);
const Receipt = Type.Object({ text: Type.String() });
const Receipts = Type.Array(Type.String());

/** What came of each command that has run, from what the task keeps between steps. */
export const receiptsOf = (memo: unknown): string[] => (Value.Check(Receipts, memo) ? memo : []);

export const receiptOf = (result: unknown): string | undefined =>
  Value.Check(Receipt, result) ? result.text : undefined;

/** What the approver is shown, as the kernel keeps it. */
export const shownOf = ({ description, target }: InboxRequest): Shown => ({
  words: description,
  target,
});

/** Only share the receipt. A command result can contain the approver's private information. */
function receipt(
  command: InboxCall["command"],
  result: unknown,
): { text: string; stopped?: boolean } {
  if (command === "pin.add") {
    return { text: "Pinned to Home." };
  }
  if (command === "pin.remove") {
    return { text: "Unpinned from Home." };
  }
  if (command === "load.schedule") {
    return { text: "Schedule updated." };
  }
  const job = command === "load.history.start" ? "History load" : "Load";
  const fields = fieldsOf(result);
  const run = fieldsOf(fields.get("run") ?? fields.get("historyLoad"));
  const id = run.get("id");
  if (typeof id === "string") {
    // A successful start call can already report an unsuccessful run.
    const status = String(run.get("status"));
    return {
      text: `${job} · ${id} · ${status}`,
      stopped: ["failed", "canceled", "canceling"].includes(status),
    };
  }
  if (command === "load.history.start" && fields.get("runs") === 0) {
    return { text: "All requested days were already loaded. Nothing started." };
  }
  return { text: `${job} requested.` };
}

interface Parts {
  readonly commands: Commands;
  /** The person's context as they are now. */
  readonly contextOf: (person: string) => Promise<Context>;
  readonly repoDir: string;
}

/** Reads the targets again. What it can't read stops the work before anything runs. */
async function live(
  { commands, contextOf }: Parts,
  calls: InboxCall[],
  person: string,
): Promise<{ context: Context; shown: Shown }> {
  try {
    const context = await contextOf(person);
    const proposal = { to: person, commands: calls };
    return { context, shown: shownOf(await review(context, commands, proposal, context.person)) };
  } catch (error) {
    if (error instanceof CommandError) {
      throw new Refused(
        `Approved, but Dipper couldn’t finish (${error.code}). No later commands ran.`,
      );
    }
    // Its words may hold data, and nothing has run yet.
    throw new Later("Dipper couldn’t check the target.", 1000);
  }
}

async function runOne(parts: Parts, call: InboxCall, person: string, target: string | undefined) {
  const { context, shown } = await live(parts, [call], person);
  if (target !== shown.target) {
    throw new Refused(
      `The target for ${call.command} changed. This and later commands did not run. Send a new request for the remaining work.`,
    );
  }
  const reply = await parts.commands.run(call.command, call.input, context);
  if (!reply.ok) {
    throw new Refused(
      `Approved, but ${call.command} failed (${reply.error.code}). No later commands ran.`,
    );
  }
  const { text, stopped } = receipt(call.command, reply.result);
  if (stopped === true) {
    throw new Refused(`${text}\nNo later commands ran.`);
  }
  return text;
}

function requestTask(parts: Parts): Task {
  return defineTask({
    name: REQUEST_TASK,
    input: Commanded,
    output: Receipt,
    changes: () => true,
    barred: async ({ commands: calls }, person) =>
      eligible(parts.commands, calls, findPerson(await readAccessFile(parts.repoDir), person))
        ? undefined
        : "The person named can't run every command. Choose someone with access.",
    look: async ({ commands: calls }, person) => (await live(parts, calls, person)).shown,
    run: async ({ commands: calls }, { memo, person, target, now }) => {
      const done = receiptsOf(memo);
      const call = calls[done.length];
      if (call !== undefined) {
        done.push(await runOne(parts, call, person, target?.split(".")[done.length]));
      }
      if (done.length < calls.length) {
        return { wait: { until: now }, memo: done };
      }
      return { result: { text: done.at(-1) ?? "" }, outcome: done.join("\n") };
    },
  });
}

/** The kernel, for a person who sends or answers a request. It runs commands only as them. */
export function requestKernel(context: Context, commands: Commands): Kernel {
  const contextOf = async (person: string): Promise<Context> => {
    if (person !== personOf(context)) {
      throw new Error("A call can only run work as its own person.");
    }
    return { ...context, person: findPerson(await readAccessFile(context.repoDir), person) };
  };
  return openWork(context, [requestTask({ commands, contextOf, repoDir: context.repoDir })]);
}

/** Where work that a thread asked for came from, in the kernel's log. */
export const originOf = (thread: string): string => `inbox:${thread}`;

/** The thread that asks what the steps of a workflow's run ask. */
export const workflowThread = (run: string): string => `workflow-${run}`;

/** The thread that asks for this work, where one does. */
export function threadOf({ origin, parent }: Pick<Run, "origin" | "parent">): string | undefined {
  if (origin?.startsWith("inbox:") === true) {
    return origin.slice("inbox:".length);
  }
  return parent === null ? undefined : workflowThread(parent);
}

/** The message with the id of the run that will wait for its answer, for one that asks for commands. */
export const withRun = <M extends InboxMessage>(message: M): M =>
  message.request?.commands === undefined
    ? message
    : { ...message, request: { ...message.request, run: runId(message.id) } };

/**
 * Starts the run that waits for the answer to a request, asking what the message shows. Its id
 * comes from the message, so starting it again, as an answer does, changes nothing. That gives a
 * request that was sent before Inbox used the kernel, or was cut off as it was sent, its run.
 */
export async function openRun(k: Kernel, thread: string, message: InboxMessage): Promise<string> {
  const { id, author, request } = message;
  if (request?.commands === undefined) {
    throw new Error("Only a request for commands has a run.");
  }
  const via = author === "Dipper" ? "agent" : "person";
  return refusing(
    start(
      k,
      { person: author, via },
      {
        ...{ task: REQUEST_TASK, input: { commands: request.commands }, key: id },
        ...{ as: request.to, origin: originOf(thread), shown: shownOf(request) },
      },
    ),
  );
}

/** Starts the run of a message that was just sent, if it asks for one. */
export async function openRunOf(
  context: Context,
  commands: Commands,
  thread: string,
  message: InboxMessage,
): Promise<void> {
  if (message.request?.commands !== undefined) {
    await openRun(requestKernel(context, commands), thread, message);
  }
}

/** The task, for a server that does work as whoever it is for. */
export const serverRequestTask = (
  repoDir: string,
  commands: Commands,
  contextFor: (person: string) => Promise<Context | undefined>,
): Task =>
  requestTask({
    commands,
    repoDir,
    contextOf: async (person) => {
      const context = await contextFor(person);
      if (context === undefined) {
        throw new CommandError("forbidden", "They no longer have access.");
      }
      return context;
    },
  });
