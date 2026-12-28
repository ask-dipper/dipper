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
import { effectId, forWork } from "../tasks/activity.ts";
import { openWork, refusing } from "../tasks/open.ts";
import { start } from "../kernel/runs.ts";
import { defineTask, Later, Refused, type Kernel, type Shown, type Task } from "../kernel/types.ts";
import { InboxCall, type InboxRequest } from "./content.ts";
import { eligible, review } from "./requests.ts";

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
export const shownOf = ({ description, details, target }: InboxRequest): Shown => ({
  words: [description, details].filter(Boolean).join("\n\n"),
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
  if (command === "skill.publish") {
    return { text: "Skill published." };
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
  workId?: string,
): Promise<{ context: Context; shown: Shown }> {
  try {
    const owner = await contextOf(person);
    const context =
      workId === undefined
        ? owner
        : { ...owner, activity: await forWork(owner, workId), operationId: undefined };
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

async function runOne(
  parts: Parts,
  call: InboxCall,
  {
    id,
    person,
    target,
    index,
  }: { id: string; person: string; target: string | undefined; index: number },
) {
  const { context, shown } = await live(parts, [call], person, id);
  if (target !== shown.target) {
    throw new Refused(
      `The target for ${call.command} changed. This and later commands did not run. Send a new request for the remaining work.`,
    );
  }
  const reply = await parts.commands.run(call.command, call.input, {
    ...context,
    operationId: await effectId(context.work, id, String(index)),
    partOf: id,
  });
  if (!reply.ok) {
    if (reply.error.code === "unsure") {
      // A refusal says nothing happened. This change needs a person to check it instead.
      throw new Error("Dipper couldn't confirm the outcome of the approved command.");
    }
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
    run: async ({ commands: calls }, { id, memo, person, target, now }) => {
      const done = receiptsOf(memo);
      const call = calls[done.length];
      if (call !== undefined) {
        done.push(
          await runOne(parts, call, {
            id,
            person,
            target: target?.split(".")[done.length],
            index: done.length,
          }),
        );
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
const originOf = (thread: string): string => `inbox:${thread}`;

/** The thread that work came from, where it came from one. */
export const threadOf = (origin: string): string | undefined =>
  origin.startsWith("inbox:") ? origin.slice("inbox:".length) : undefined;

/** One work key per approval. Reopening it after an interruption is idempotent. */
export async function openRun(
  k: Kernel,
  id: string,
  starter: string,
  request: InboxRequest,
): Promise<void> {
  await refusing(
    start(
      k,
      { person: starter, via: "person" },
      {
        task: REQUEST_TASK,
        input: { commands: request.commands },
        key: id,
        as: request.to,
        origin: originOf(id),
        shown: shownOf(request),
      },
    ),
  );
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
