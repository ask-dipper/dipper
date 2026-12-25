// Made-up tasks for tests of the kernel.
import Type from "typebox";
import type { Act } from "../kernel/schema.ts";
import { defineTask, type Answer, type Call, type Task, type TaskName } from "../kernel/types.ts";

export interface TaskWays {
  readonly changes?: boolean;
  readonly safeAgain?: boolean;
  readonly output?: Type.TSchema;
  readonly target?: () => string;
  readonly barred?: (person: string) => string | undefined;
  /** What its input says about itself. */
  readonly act?: (input: unknown) => Act;
}

/** A task that takes anything, for tests. */
export const taskFor = (
  name: TaskName,
  run: (input: unknown, call: Call) => Promise<Answer>,
  {
    changes = false,
    safeAgain = false,
    output = Type.Unknown(),
    target,
    barred,
    act,
  }: TaskWays = {},
): Task =>
  defineTask({
    ...{ name, output, safeAgain, run, input: Type.Unknown(), changes: () => changes },
    barred: async (_input, person) => Promise.resolve(barred?.(person)),
    look: async () => Promise.resolve({ words: `Do ${name}`, target: target?.() ?? "same" }),
    ...(act === undefined ? {} : { act: async (input: unknown) => Promise.resolve(act(input)) }),
  });
