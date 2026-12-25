import Type from "typebox";
import { folder } from "../kernel/db.ts";
import { kernel, start, type Kernel } from "../kernel/kernel.ts";
import { runOf, savePerson } from "../kernel/store.ts";
import type { Caller, Run, Task } from "../kernel/types.ts";
import { workflow } from "../layers/workflow.ts";
import { routine } from "../layers/routine.ts";

export const ANA: Caller = { person: "ana", via: "person" };
export const MONDAY = new Date("2026-03-02T14:00:00Z"); // 9:00 in New York.

/** A task with loose shapes, for tests. */
export const task = (name: string, run: Task["run"], over: Partial<Task> = {}): Task => ({
  name, about: name, input: Type.Unknown(), output: Type.Unknown(), changes: false, ...over, run,
});

export interface Clock { at: Date; pass: (ms: number) => void }
export const clock = (at = MONDAY): Clock => ({
  at, pass(ms) { this.at = new Date(this.at.getTime() + ms); },
});

export async function kitchen(tasks: readonly Task[], time = clock()): Promise<Kernel & { time: Clock }> {
  const k = await kernel(folder(), [workflow, routine, ...tasks], { now: () => time.at });
  await savePerson(k.db, { id: "ana", name: "Ana", can: ["*"] });
  await savePerson(k.db, { id: "ben", name: "Ben", can: [] });
  return Object.assign(k, { time });
}

export const go = async (k: Kernel, name: string, input: unknown = {}, over: object = {}): Promise<string> =>
  start(k, ANA, { task: name, input, ...over });

export async function read(k: Kernel, id: string): Promise<Run> {
  const run = await runOf(k.db, id);
  if (run === undefined) throw new Error(`no run ${id}`);
  return run;
}
export const asked = async (k: Kernel): Promise<Run[]> =>
  (await k.db.query("SELECT * FROM run WHERE question IS NOT NULL AND state = 'waiting' ORDER BY seq")) as unknown as Run[];
export const stepOf = async (k: Kernel, name: string): Promise<Run> => {
  const [row] = await k.db.query("SELECT * FROM run WHERE step = $1 ORDER BY seq DESC LIMIT 1", [name]);
  return row as unknown as Run;
};
