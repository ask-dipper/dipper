// run.answer, run.retry, run.settle and run.take_over: what a person does about Dipper's own work that didn't
// end well (concept/work.md). run.get and run.cancel (runs.ts) take the same runs.
import Type from "typebox";
import { defineCommand, type Command, type Commands } from "../command.ts";
import { requestKernel } from "../inbox/task.ts";
import { callerOf, openWork, refusing } from "../tasks/open.ts";
import { WorkRun } from "../tasks/schema.ts";
import { readWork } from "../tasks/view.ts";
import { noteAnswer } from "../inbox/answer.ts";
import { answer, retry, settle, takeOver } from "../kernel/runs.ts";
import { advance } from "../kernel/steps.ts";
import { strict } from "../strict.ts";

const WorkId = Type.String({ pattern: "^r_", description: "The work's id, which starts r_." });
const Note = Type.Optional(
  Type.String({ maxLength: 500, description: "Why, for the log. Leave out anyone's data." }),
);

/** Only a person can say what they saw, or put their own access behind someone's work. */
const BY_HAND = { effects: "write", role: "viewer", mcp: false, agent: false } as const;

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
    return { result: await readWork(context, id) };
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
      return { result: await readWork(context, id) };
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
      return { result: await readWork(context, id) };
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
      return { result: await readWork(context, id) };
    },
  });
  return [runRetry, runAnswer, runSettle, runTakeOver];
}
