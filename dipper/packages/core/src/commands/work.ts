// run.needing, run.answer, run.retry, run.settle and run.take_over: what a person does about Dipper's own work that didn't
// end well (concept/work.md). run.get and run.cancel (runs.ts) take the same runs.
import Type from "typebox";
import { defineCommand, type Command, type Commands } from "../command.ts";
import { requestKernel } from "../inbox/task.ts";
import { callerOf, openWork, refusing } from "../tasks/open.ts";
import { WorkNeeding, WorkRun } from "../tasks/schema.ts";
import { workNeeding } from "../tasks/needing.ts";
import { readRunOf } from "../workflows/view.ts";
import { noteAnswer } from "../inbox/answer.ts";
import { answer, retry, settle, takeOver } from "../kernel/runs.ts";
import { advance } from "../kernel/steps.ts";
import { NOTHING, strict } from "../strict.ts";

const WorkId = Type.String({ pattern: "^r_", description: "The work's id, which starts r_." });
const Note = Type.Optional(
  Type.String({ maxLength: 500, description: "Why, for the log. Leave out anyone's data." }),
);

/** Only a person can say what they saw, or put their own access behind someone's work. */
const BY_HAND = { effects: "write", role: "viewer", mcp: false, agent: false } as const;

const runNeeding = defineCommand({
  name: "run.needing",
  description:
    "Lists Dipper's own work that needs someone, newest first and 200 at most: work that is stuck because its person can no longer do it, and changes that were cut off, so they may or may not have happened. Says what each came from, whose it is, why, and since when, and never what it said. You see your own and what you asked for. An admin sees everyone's.",
  guidance:
    "Use for 'is anything stuck' or 'what is waiting for an admin'. For stuck work, its person tries again with run.retry once they have access, or an admin uses run.take_over or run.cancel. For a change that may have happened, a person checks, then says so with run.settle. Never guess whether it happened.",
  input: NOTHING,
  output: Type.Object({ work: Type.Array(WorkNeeding) }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({ result: { work: await workNeeding(context) } }),
});

const runSettle = defineCommand({
  ...BY_HAND,
  name: "run.settle",
  description:
    "Says whether a change that was cut off happened, once you have checked. Dipper never repeats one by itself. For the person it runs as, or an admin.",
  input: Type.Object(
    {
      run: WorkId,
      happened: Type.Boolean({ description: "True when the change did happen." }),
      note: Note,
    },
    strict,
  ),
  output: WorkRun,
  run: async ({ run: id, happened, note }, context) => {
    const said = { happened, ...(note === undefined ? {} : { note }) };
    await refusing(settle(openWork(context, []), callerOf(context), id, said));
    return { result: await readRunOf(context, id) };
  },
});

/** The commands. Work that asks its person again does so at once, where this process can look. */
export function workCommands(commands: Commands): Command[] {
  const runRetry = defineCommand({
    name: "run.retry",
    description:
      "Tries your own work again after it failed, was cancelled, or got stuck, from where it stopped. What was done stays done. A change asks you again first, and nobody but you can answer.",
    input: Type.Object({ run: WorkId }, strict),
    output: WorkRun,
    effects: "write",
    role: "viewer",
    mcp: false,
    run: async ({ run: id }, context) => {
      const k = requestKernel(context, commands);
      await refusing(retry(k, callerOf(context), id));
      await advance(k, id);
      return { result: await readRunOf(context, id) };
    },
  });
  const runAnswer = defineCommand({
    ...BY_HAND,
    name: "run.answer",
    description:
      "Says yes or no to what work of yours asks. Read it first with run.get, and give back its seen, so a yes counts only for what you were shown.",
    input: Type.Object(
      { run: WorkId, seen: Type.String(), yes: Type.Boolean(), note: Note },
      strict,
    ),
    output: WorkRun,
    run: async ({ run: id, note, ...said }, context) => {
      const k = requestKernel(context, commands);
      const reply = { ...said, ...(note === undefined ? {} : { note }) };
      await refusing(answer(k, callerOf(context), id, reply));
      await noteAnswer(context, await advance(k, id));
      return { result: await readRunOf(context, id) };
    },
  });

  const runTakeOver = defineCommand({
    ...BY_HAND,
    name: "run.take_over",
    description:
      "Carries on, as you, work whose person can no longer do it. For admins, who need the access the work needs. A question it was asking is asked of you.",
    input: Type.Object({ run: WorkId }, strict),
    output: WorkRun,
    run: async ({ run: id }, context) => {
      const k = requestKernel(context, commands);
      await refusing(takeOver(k, callerOf(context), id));
      await advance(k, id);
      return { result: await readRunOf(context, id) };
    },
  });
  return [runNeeding, runRetry, runAnswer, runSettle, runTakeOver];
}
