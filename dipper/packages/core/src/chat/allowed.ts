// What a person allows in chat, as the kernel's work (concept/work.md). The kernel holds the yes
// and makes each change once. The chat, which is kept elsewhere, is then told how it went. When
// Dipper stops partway, whichever process looks next goes on from there, so the chat always hears.
import Type from "typebox";
import { Value } from "typebox/value";
import { isRoutineKey } from "../access/person.ts";
import type { Context } from "../command.ts";
import { parsedJson } from "../json.ts";
import { answer, forgetFrom, runId, start } from "../kernel/runs.ts";
import { isAsking, isOver } from "../kernel/schema.ts";
import { advance } from "../kernel/steps.ts";
import { defineTask, Refused, type Caller, type Kernel, type Task } from "../kernel/types.ts";
import { effectId, forWork, resolveOrigin, workKey } from "../tasks/activity.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { buildsOn } from "./builds-on.ts";
import {
  AllowedWrite,
  CommandCall,
  Ran,
  type Approvals,
  type ChatWork,
  type Decided,
  type Ended,
} from "./approvals.ts";

const ALLOWED_TASK = "command:chat.allowed";
const CALL_TASK = "command:chat.call";

const AllowedCall = Type.Object({
  conversation: Type.String(),
  owner: Type.String(),
  approver: Type.Optional(Type.String()),
  /** What the person was asked, for a question about trying it again. */
  asked: Type.String(),
  call: CommandCall,
  testRun: Type.Optional(Type.Boolean()),
});

/** Names a conversation as what work came from. */
const originOf = (conversation: string): string => `chat:${conversation}`;

const keyOf = ({ conversation, set }: Pick<AllowedWrite, "conversation" | "set">): string =>
  `${originOf(conversation)}:${set}`;

const chatWorkKey = (write: Pick<AllowedWrite, "conversation" | "set">): string =>
  workKey(keyOf(write));

/** What the person was asked, such as "Publish Weekly sales?". */
export const wordsOf = ({ questions }: Pick<AllowedWrite, "questions">): string =>
  questions[0]?.question ?? "";

/** A call runs with the access of whoever allowed it, so nobody else can take it over. */
const barredFor = (owner: string, person: string): string | undefined =>
  owner === person ? undefined : "A change in a chat runs only as the person who allowed it.";

/** Makes one allowed call. One that is cut off is never made again. */
const callTask = ({ run }: ChatWork, place?: Pick<Context, "origins" | "work" | "now">): Task =>
  defineTask({
    name: CALL_TASK,
    input: AllowedCall,
    output: Ran,
    changes: () => true,
    barred: async ({ owner }, person) => Promise.resolve(barredFor(owner, person)),
    look: async ({ asked, call }) =>
      Promise.resolve({ words: `Try again: ${asked} (${call.command})`, target: "" }),
    run: async ({ conversation, owner, approver, call, testRun }, { id }) => {
      const activity = place && (await forWork(place, id));
      const result = await run(owner, conversation, call, {
        testRun,
        approver,
        activity,
        operationId: await effectId(place?.work, id),
        partOf: id,
      });
      return { result, outcome: result.ok ? "It worked." : "It failed." };
    },
  });

type Child = Parameters<Task["run"]>[1]["runs"][number];

function endOf({ result, state, error }: Child): Ended {
  if (Value.Check(Ran, result)) {
    return result;
  }
  return { ok: false, why: state === "unknown" ? null : (error ?? "It was stopped.") };
}

function wentOf(ended: readonly Ended[], calls: number): string {
  const worked = ended.filter(({ ok }) => ok).length;
  const summary = `${String(worked)} of ${String(calls)} worked.`;
  if (ended.some((one) => "why" in one && one.why === null)) {
    return `${summary} The last attempt is unconfirmed. No later calls ran.`;
  }
  return summary;
}

const askOf = ({ command, input }: CommandCall) => ({
  command,
  input: parsedJson(input),
});

/** The call to make next, or undefined when the rest don't run. */
function nextOf(calls: readonly CommandCall[], runs: readonly Child[]): CommandCall | undefined {
  const call = calls[runs.length];
  const last = runs.at(-1);
  // After one that may or may not have happened, nothing that could build on it runs.
  const sure = last === undefined || last.state === "done" || last.state === "failed";
  if (call === undefined || !sure) {
    return undefined;
  }
  // Nor does one that builds on a change that failed, or anything after it.
  const failed = runs.flatMap((ran, index) => (endOf(ran).ok ? [] : (calls[index] ?? [])));
  return failed.some((earlier) => buildsOn(askOf(call), askOf(earlier))) ? undefined : call;
}

/** Asks, then makes the calls in order, since one may build on another, then tells the chat. */
const allowedTask = ({ tell }: ChatWork): Task =>
  defineTask({
    name: ALLOWED_TASK,
    input: AllowedWrite,
    output: Type.Null(),
    changes: () => true,
    // Each call is a run of its own. What this does itself, starting them and telling, can repeat.
    safeAgain: true,
    barred: async ({ owner }, person) => Promise.resolve(barredFor(owner, person)),
    look: async (write) => Promise.resolve({ words: wordsOf(write), target: "" }),
    run: async (write, { runs, person }) => {
      const { calls, conversation, owner, approver, testRun } = write;
      const last = runs.at(-1);
      if (last !== undefined && !isOver(last)) {
        return { wait: { runs: true } };
      }
      const call = nextOf(calls, runs);
      if (call !== undefined) {
        const asked = wordsOf(write);
        const input = {
          conversation,
          owner,
          asked,
          call,
          ...(testRun === undefined ? {} : { testRun }),
          ...(approver === undefined ? {} : { approver }),
        };
        const step = String(runs.length + 1);
        const allowed = `${approver ?? person} allowed it in chat.`;
        return {
          wait: { runs: true },
          start: [{ step, task: CALL_TASK, input, allowed }],
          memo: step,
        };
      }
      const ended = runs.map(endOf);
      await tell(person, write, ended);
      return { result: null, outcome: wentOf(ended, calls.length) };
    },
  });

/** The tasks, for the chat itself and for the server's loop, which goes on with what was cut off. */
export const chatTasks = (
  work: ChatWork,
  place?: Pick<Context, "origins" | "work" | "now">,
): Task[] => [allowedTask(work), callTask(work, place)];

/** Gives the kernel the answer. False when another came first. */
async function answered(k: Kernel, by: Caller, id: string, yes: boolean): Promise<boolean> {
  const run = await k.store.read(id);
  if (run?.question === undefined || run.question === null || !isAsking(run)) {
    return false;
  }
  try {
    await answer(k, by, id, { yes, seen: run.question.seen });
    return true;
  } catch (error) {
    if (error instanceof Refused) {
      return false;
    }
    throw error;
  }
}

/** Puts the write to the kernel with the person's answer. The first answer counts. */
async function decide(k: Kernel, by: Caller, write: AllowedWrite, yes: boolean): Promise<Decided> {
  const shown = { words: wordsOf(write), target: "" };
  const about = { key: keyOf(write), origin: originOf(write.conversation), shown };
  const id = await start(k, by, { task: ALLOWED_TASK, input: write, ...about });
  const mine = await answered(k, by, id, yes);
  return { mine, allowed: (await k.store.read(id))?.state !== "stopped" };
}

/** Sees an allowed write through here, without waiting for the server's loop to come round. */
async function carryOut(k: Kernel, write: AllowedWrite): Promise<void> {
  const id = runId(keyOf(write));
  for (let step = 0; step <= write.calls.length; step++) {
    const run = await advance(k, id);
    if (run === undefined || isOver(run)) {
      return;
    }
    const next = (await k.store.children(id)).find((child) => !isOver(child));
    await (next === undefined ? undefined : advance(k, next.id));
  }
  await advance(k, id);
}

/**
 * Sets that the kernel won't finish: it never had them, as on a server with no database that has
 * started again, or they ended without the chat being told, as when someone cancelled them.
 */
async function lost(k: Kernel, conversation: string, sets: readonly string[]): Promise<string[]> {
  const found = await Promise.all(
    sets.map(async (set) => ({
      set,
      run: await k.store.read(runId(keyOf({ conversation, set }))),
    })),
  );
  return found.flatMap(({ set, run }) => (run === undefined || isOver(run) ? [set] : []));
}

/** The caller's answers in chat, kept in the kernel. Undefined where the chat keeps them itself. */
export function approvalsOf(context: Context): Approvals | undefined {
  const work = context.conversations?.work;
  if (work === undefined || context.work === undefined) {
    return undefined;
  }
  const k = openWork(context, chatTasks(work, context));
  const by = callerOf(context);
  return {
    decide: async (write, yes, request) => {
      // The approval belongs to the person answering. The worker continues the
      // original instruction, even if another message arrives before it runs.
      if (yes && request && context.origins) {
        const source = await resolveOrigin(context, request);
        await context.origins.save(chatWorkKey(write), source, context.now());
      }
      // The chat has checked that whoever answers for a routine looks after it.
      const answersFor = isRoutineKey(write.owner) ? { ...by, for: write.owner } : by;
      return decide(k, answersFor, write, yes);
    },
    carryOut: async (write) => carryOut(k, write),
    lost: async (conversation, sets) => lost(k, conversation, sets),
  };
}

/** Clears the words of what a deleted conversation asked for. */
export async function forgetChat(context: Context, conversation: string): Promise<void> {
  if (context.work !== undefined) {
    await forgetFrom(openWork(context, []), callerOf(context), originOf(conversation));
  }
}
