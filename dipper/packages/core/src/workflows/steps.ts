// The kernel's task that does one step of a workflow: a command, as the person the workflow runs
// for. It reads the earlier steps it uses where the kernel keeps them, and keeps its own whole
// result there for the ones after it.
import { createHash } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { stringify } from "yaml";
import { asksFirst } from "../asks.ts";
import type { CallContext } from "../calls/caller.ts";
import type { Commands } from "../calls/command.ts";
import { canonical, isRecord } from "../json.ts";
import { defineTask, Refused, type Task } from "../kernel/types.ts";
import type { WorkStore } from "../kernel/store.ts";
import { fill, inside, type Ref } from "./refs.ts";
import { Given, Workflow } from "./schema.ts";

export const WORKFLOW_TASK = "command:workflow.run";
export const STEP_TASK = "command:workflow.step";

/** What a run of a workflow is given. It holds the whole text, so a later edit never changes it. */
export const WorkflowWork = Type.Object({
  owner: Type.String(),
  name: Type.String(),
  /** The workflow and each one it runs, by name. */
  flows: Type.Record(Type.String(), Workflow),
  given: Type.Record(Type.String(), Given),
  /** Whether nothing else tells its owner when it stops, as a routine does. */
  tells: Type.Boolean(),
});
export type WorkflowWork = Static<typeof WorkflowWork>;

/** What it keeps between steps. */
export const WorkflowMemo = Type.Object({
  /** The steps that were left out. */
  skipped: Type.Array(Type.String()),
  /** The questions its owner was told of. */
  told: Type.Array(Type.String()),
  /** What it gives, once every step is done and only clearing up is left. */
  ended: Type.Optional(Type.Object({ output: Type.Unknown() })),
});
export type WorkflowMemo = Static<typeof WorkflowMemo>;

export const memoOf = (memo: unknown): WorkflowMemo =>
  Value.Check(WorkflowMemo, memo) ? memo : { skipped: [], told: [] };

const StepWork = Type.Object({
  owner: Type.String(),
  /** The workflow's run. */
  run: Type.String(),
  command: Type.String(),
  /** As the workflow has it, with "$…" where it uses an input or an earlier step. */
  input: Type.Record(Type.String(), Type.Unknown()),
});
type StepWork = Static<typeof StepWork>;

/** Runs only as whoever it is for, whose access its steps have read with. */
export const barredFor = (owner: string, person: string): string | undefined =>
  owner === person ? undefined : "A workflow runs only as whoever started it.";

const GONE = "What this workflow was given is gone.";

/** Finds what a "$…" value names, among a run's inputs and the steps it has done. */
export async function finderFor(
  store: WorkStore,
  run: string,
): Promise<(ref: Ref) => Promise<unknown>> {
  const [row, children] = await Promise.all([store.read(run), store.children(run)]);
  if (row === undefined || !Value.Check(WorkflowWork, row.input)) {
    throw new Refused(GONE);
  }
  const { given } = row.input;
  const { skipped } = memoOf(row.memo);
  return async ({ name, path }) => {
    if (skipped.includes(name)) {
      return Promise.resolve(null);
    }
    const from = Object.hasOwn(given, name)
      ? given[name]
      : children.find(({ step }) => step === name)?.result;
    const found = inside(from, path);
    if (found === undefined) {
      throw new Refused(`${name} gave nothing called ${path.join(".")}.`);
    }
    return Promise.resolve(found);
  };
}

/** The most rows of one table that a step can hand on. */
export const MOST_ROWS = 10_000;

/** Whether any list in a value is longer than a step can hand on. */
function tooLong(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > MOST_ROWS || value.some(tooLong);
  }
  return isRecord(value) && Object.values(value).some(tooLong);
}

const isCut = (table: unknown): boolean => isRecord(table) && table["truncated"] === true;

/**
 * Refuses a result that later steps would take for all of it. A query that asks for its first rows
 * alone has them.
 */
function mustBeWhole(result: unknown, input: Readonly<Record<string, unknown>>): void {
  const tables = isRecord(result) && isRecord(result["tables"]) ? result["tables"] : {};
  const cut = (isCut(result) && input["limit"] === undefined) || Object.values(tables).some(isCut);
  if (cut || tooLong(result)) {
    const most = MOST_ROWS.toLocaleString("en-US");
    throw new Refused(
      `It gave more rows than a step can hand on, which is ${most} at most. Group them more coarsely, filter them, or give a query a limit.`,
    );
  }
}

/** The most of what a change would be given that its question shows. */
const SHOWN = 4000;

/** What a person is asked, with all that the command would be given. */
function questionFor(title: string, command: string, input: Record<string, unknown>): string {
  const text = stringify(input, { lineWidth: 100 }).trimEnd();
  const rest = text.length - SHOWN;
  const shown = rest > 0 ? `${text.slice(0, SHOWN)}\n… and ${String(rest)} more characters.` : text;
  return `${title} asks to run ${command} with:\n\n${shown}`;
}

interface StepParts<C extends CallContext> {
  readonly store: WorkStore;
  readonly commands: Commands<C>;
  /** The person's context as they are now. */
  readonly contextOf: (person: string) => Promise<C>;
}

export function stepTask<C extends CallContext>(parts: StepParts<C>): Task {
  const { store, commands, contextOf } = parts;
  const asks = (command: string, input: unknown): boolean => {
    const found = commands.find(command);
    return found === undefined || asksFirst(found, input);
  };
  const filled = async ({ run, input }: StepWork): Promise<Record<string, unknown>> => {
    const value = await fill(input, await finderFor(store, run));
    return isRecord(value) ? value : {};
  };
  const titleOf = async (run: string): Promise<string> => {
    const work = (await store.read(run))?.input;
    return Value.Check(WorkflowWork, work) ? (work.flows[work.name]?.title ?? work.name) : "";
  };
  return defineTask({
    name: STEP_TASK,
    input: StepWork,
    output: Type.Unknown(),
    changes: ({ command, input }) => asks(command, input),
    barred: async ({ owner }, person) => Promise.resolve(barredFor(owner, person)),
    look: async (work) => {
      const input = await filled(work);
      return {
        words: questionFor(await titleOf(work.run), work.command, input),
        target: createHash("sha256")
          .update(canonical([work.command, input]))
          .digest("hex"),
      };
    },
    run: async (work, { person }) => {
      const { command } = work;
      const input = await filled(work);
      const changes = asks(command, work.input);
      if (!changes && asks(command, input)) {
        throw new Refused(`What makes ${command} ask first must be written in the workflow.`);
      }
      const reply = await commands.run(command, input, await contextOf(person));
      if (!reply.ok) {
        const { code, message } = reply.error;
        const words = `${command}: ${message}`;
        // A service that is down for now may answer the next try.
        throw !changes && code === "upstream"
          ? new Error(words)
          : new Refused(words, `${command} failed (${code}).`);
      }
      if (!changes) {
        mustBeWhole(reply.result, input);
      }
      return { result: reply.result, outcome: `${command} ran.` };
    },
  });
}
