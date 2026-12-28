// run.needing, run.answer, run.retry and run.settle: what a person does about Dipper's own work that didn't
// end well (concept/work.md). run.get and run.cancel (runs.ts) take the same runs.
import Type from "typebox";
import { defineCommand, type Command, type Commands } from "../command.ts";
import { CommandError } from "../errors.ts";
import { requestKernel } from "../inbox/task.ts";
import { callerOf, openWork, refusing } from "../tasks/open.ts";
import { WorkNeeding, WorkRun } from "../tasks/schema.ts";
import { workNeeding } from "../tasks/needing.ts";
import { readWork } from "../tasks/view.ts";
import { noteAnswer } from "../inbox/answer.ts";
import { answer, noteRun, openRun, retry, settle, updateRun } from "../kernel/runs.ts";
import { MAX_NOTE_BYTES, WorkArtifact, WorkStep } from "../kernel/schema.ts";
import { advance } from "../kernel/steps.ts";
import type { TaskName } from "../kernel/types.ts";
import { NOTHING, strict } from "../strict.ts";

const WorkId = Type.String({ pattern: "^r_", description: "The work's id, which starts r_." });
const TaskId = Type.String({
  pattern: "^(command|function|skill):.+",
  description: "Task name, such as skill:rebuild-a-tool or command:work.",
});

function toTaskName(raw: string): TaskName {
  if (raw.startsWith("command:")) {
    return `command:${raw.slice("command:".length)}`;
  }
  if (raw.startsWith("function:")) {
    return `function:${raw.slice("function:".length)}`;
  }
  return `skill:${raw.slice("skill:".length)}`;
}
const Note = Type.Optional(
  Type.String({ maxLength: 500, description: "Why, for the log. Leave out anyone's data." }),
);

/** Only a person can say what they saw, or give their own yes. */
const BY_HAND = { effects: "write", role: "viewer", mcp: false, agent: false } as const;

const runNeeding = defineCommand({
  name: "run.needing",
  description:
    "Lists Dipper's own work that needs someone, newest first and 200 at most: work that is stuck because its person can no longer do it, and changes that were cut off, so they may or may not have happened. Says what each came from, whose it is, why, and since when, and never what it said. You see your own and what you asked for. An admin sees everyone's.",
  guidance:
    "Use for 'is anything stuck' or 'what is waiting for an admin'. For stuck work, its person tries again with run.retry once they have access, or an admin stops it with run.cancel. For a change that may have happened, a person checks, then says so with run.settle. Never guess whether it happened.",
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
    return { result: await readWork(context, id) };
  },
});

const runStart = defineCommand({
  name: "run.start",
  summary: "Opens a long-running run to track multi-step work across conversations.",
  description:
    "Opens a top-level Dipper run (r_*) parked in waiting with a human title and optional summary, steps, linked artifacts, and initial markdown note. Any later conversation can find it with run.list (kind: 'work') and pick it up with run.get.",
  guidance:
    "Use to start tracking multi-session work (such as rebuilding a tool or a multi-step migration) so it survives across conversations.",
  input: Type.Object(
    {
      title: Type.String({ minLength: 1, maxLength: 200, description: "Short human title." }),
      task: Type.Optional(TaskId),
      key: Type.Optional(
        Type.String({ minLength: 1, maxLength: 120, description: "Optional idempotency key." }),
      ),
      origin: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 200,
          description: "What started it, e.g. chat:<id>.",
        }),
      ),
      summary: Type.Optional(Type.String({ maxLength: 2000 })),
      steps: Type.Optional(Type.Array(WorkStep)),
      artifacts: Type.Optional(Type.Array(WorkArtifact)),
      note: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: MAX_NOTE_BYTES,
          description: "Optional initial markdown note (at most 8 KB).",
        }),
      ),
    },
    strict,
  ),
  output: WorkRun,
  effects: "write",
  unasked: true,
  role: "viewer",
  mcp: "analyst",
  run: async (
    { title, task = "command:work", key, origin, summary, steps, artifacts, note },
    context,
  ) => {
    const id = await refusing(
      openRun(openWork(context, []), callerOf(context), {
        task: toTaskName(task),
        title,
        key,
        origin,
        summary,
        steps,
        artifacts,
        note,
      }),
    );
    return { result: await readWork(context, id) };
  },
});

const runUpdate = defineCommand({
  name: "run.update",
  summary: "Updates a long-running run's title, summary, steps, artifacts, or status.",
  description:
    "Atomically updates a Dipper run (r_*) you own: its title, summary, ordered steps, linked artifacts, or lifecycle state (waiting, done, stopped). When steps are provided and every step is marked done (and state is not explicitly waiting), the run automatically marks itself done.",
  guidance:
    "Keep a long-running run's steps, summary, and linked drafts/conversations current as work progresses.",
  input: Type.Object(
    {
      run: WorkId,
      title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
      summary: Type.Optional(Type.String({ maxLength: 2000 })),
      steps: Type.Optional(Type.Array(WorkStep)),
      artifacts: Type.Optional(Type.Array(WorkArtifact)),
      state: Type.Optional(Type.Enum(["waiting", "done", "stopped"])),
      outcome: Type.Optional(Type.String({ maxLength: 500 })),
    },
    strict,
  ),
  output: WorkRun,
  effects: "write",
  unasked: true,
  role: "viewer",
  mcp: "analyst",
  run: async ({ run: id, ...patch }, context) => {
    await refusing(updateRun(openWork(context, []), callerOf(context), id, patch));
    return { result: await readWork(context, id) };
  },
});

const runNote = defineCommand({
  name: "run.note",
  summary: "Appends a short markdown note to a run's log.",
  description:
    "Appends a timestamped markdown note (at most 8 KB) to a Dipper run's log (r_*). Notes are append-only so parallel turns or functions never overwrite each other, and are returned in chronological order by run.get. Omit run only when called from inside a run (such as dipper.note() in a function).",
  guidance:
    "Use to record decisions settled, data-gap findings, row counts, or session handoffs on a long-running run.",
  input: Type.Object(
    {
      run: Type.Optional(WorkId),
      body: Type.String({
        minLength: 1,
        maxLength: MAX_NOTE_BYTES,
        description: "Markdown note to append (at most 8 KB).",
      }),
    },
    strict,
  ),
  output: WorkRun,
  effects: "write",
  unasked: true,
  role: "viewer",
  mcp: "analyst",
  run: async ({ run: id, body }, context) => {
    const target = id ?? context.partOf;
    if (target === undefined || !target.startsWith("r_")) {
      throw new CommandError(
        "invalid_input",
        "Name the run (r_...) to add a note to, or call dipper.note() from inside a run.",
      );
    }
    await refusing(noteRun(openWork(context, []), callerOf(context), target, body));
    return { result: await readWork(context, target) };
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
  return [runStart, runUpdate, runNote, runNeeding, runRetry, runAnswer, runSettle];
}
