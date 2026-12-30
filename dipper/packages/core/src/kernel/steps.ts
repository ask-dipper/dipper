// Moves work one step: takes the run that is due, asks or does it, saves, and lets go. Nothing is
// held while a run waits, so a wait of a week costs one row.
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pauseFor } from "node:timers/promises";
import { Value } from "typebox/value";
import { again, childOf, lineOf, over, unpassed, waiting, woken } from "./moves.ts";
import { isOver, type Line, type Question, type Run } from "./schema.ts";
import type { Room } from "./room.ts";
import type { Save, WorkStore } from "./store.ts";
import { Later, Refused, type Answer, type Kernel, type Shown, type Task } from "./types.ts";

const TRIES = 5;
const CUT_OFF = "Dipper stopped partway.";
const IN_DOUBT = "The change may or may not have happened. Check before trying again.";

export const at = (k: Kernel, ms = 0): string => new Date(k.now().getTime() + ms).toISOString();

export function taskOf(k: Kernel, name: string): Task {
  const task = k.tasks.get(name);
  if (task === undefined) {
    throw new Refused(`There is no task called ${name}.`);
  }
  return task;
}

/** Why this person may not do it now, or undefined when they may. */
export async function barredFrom(
  k: Kernel,
  { person, input }: Pick<Run, "person" | "input">,
  task: Task,
): Promise<string | undefined> {
  return (await k.person(person)) === undefined
    ? `${person} is no longer here.`
    : task.barred(input, person);
}

/** Names what was shown. A run's input never changes, so its id stands for that. The state of the target stands for the words, whose estimates may drift. */
export function questionOf(run: Pick<Run, "id" | "person">, { words, target }: Shown): Question {
  const parts = JSON.stringify([run.id, run.person, target]);
  return { words, target, seen: createHash("sha256").update(parts).digest("hex").slice(0, 16) };
}

/** Saves a change to a run this try still holds, and to the run that started it. */
async function held(
  k: Kernel,
  run: Run,
  work: (now: Run, parent: Run | undefined) => Save | undefined,
): Promise<boolean> {
  const { id, holder, parent } = run;
  return k.store.change(parent === null ? [id] : [id, parent], (runs) => {
    const now = runs.get(id);
    // Someone else has it, or it was stopped while it worked. What this try found is dropped.
    return now === undefined || now.holder !== holder
      ? undefined
      : work(now, parent === null ? undefined : runs.get(parent));
  });
}

interface Ending {
  readonly result: unknown;
  readonly outcome?: string;
}

/** Ends a run that worked, says so in its log, and wakes the run that started it. */
async function end(k: Kernel, run: Run, { result, outcome }: Ending): Promise<void> {
  const now = at(k);
  await held(k, run, (row, parent) => ({
    put: [
      over(row, "done", now, { result }),
      ...(parent === undefined ? [] : [woken(parent, now)]),
    ],
    lines: [lineOf(row, "done", now, { outcome: outcome ?? null })],
  }));
}

/**
 * Marks that it begins, or asks and lets go. From here a change may have happened, so one that is
 * cut off is not simply done again. The yes is compared where it is kept, as it begins.
 */
async function begin(k: Kernel, run: Run, task: Task): Promise<boolean> {
  const change = task.changes(run.input);
  const asks = !run.passed && (change || run.askedBy !== run.person);
  // Looking can be slow, so it is done before anything is held.
  const question = asks ? questionOf(run, await task.look(run.input, run.person)) : null;
  let began = false;
  await held(k, run, (row) => {
    const now = at(k);
    if (question !== null && row.yes !== question.seen) {
      const { words: shown, seen, target } = question;
      return {
        put: [waiting(row, { question, yes: null, agreed: null, change })],
        lines: [lineOf(row, "asked", now, { shown, seen, target })],
      };
    }
    began = true;
    const first = change && (row.tries > 0 || row.memo === null);
    return {
      put: [{ ...row, began, change, passed: true }],
      lines: first ? [lineOf(row, "began", now, { seen: row.yes, because: row.agreed })] : [],
    };
  });
  return began;
}

type Wait = Extract<Answer, { wait: unknown }>;

/** Keeps what it waits for, and starts its runs, in one save. */
async function pause(k: Kernel, run: Run, { wait, start = [], memo }: Wait): Promise<void> {
  if (wait.until === undefined && wait.runs === undefined) {
    throw new Error(`${run.task} waits for nothing.`);
  }
  const now = at(k);
  await held(k, run, (row) => {
    const until = wait.until?.toISOString() ?? null;
    const due = row.poked && wait.runs === true ? now : until;
    const add = start.map((each) => childOf(row, each, now));
    return {
      put: [waiting(row, { due, tries: 0, error: null, memo: memo ?? row.memo })],
      add,
      lines: add.map((each) => lineOf(each, "started", now, { because: `Part of ${run.id}.` })),
    };
  });
}

function check(task: Task, side: "input" | "output", value: unknown): void {
  if (!Value.Check(task[side], value)) {
    const [first] = Value.Errors(task[side], value);
    const where = first?.instancePath === "" ? "" : ` at ${String(first?.instancePath)}`;
    const what = `${task.name}: the ${side} is the wrong shape${where}: ${first?.message ?? "not allowed"}.`;
    throw side === "input" ? new Refused(what) : new Error(what);
  }
}

/** Its person can no longer do it, so it waits for them, or for an admin to take it over. */
async function strand(k: Kernel, run: Run, why: string): Promise<void> {
  await held(k, run, (row) => ({
    put: [waiting(row, { stuck: true, error: why, question: null, yes: null })],
    lines: [lineOf(row, "stuck", at(k), { error: why })],
  }));
}

/** One try: check, ask if it must, do it, and keep what came of it. */
async function attempt(k: Kernel, run: Run, stopping: AbortSignal): Promise<void> {
  const task = taskOf(k, run.task);
  check(task, "input", run.input);
  const why = await barredFrom(k, run, task);
  if (why !== undefined) {
    return strand(k, run, why);
  }
  if (!(await begin(k, run, task))) {
    return;
  }
  const runs = await k.store.children(run.id);
  const answer = await task.run(run.input, {
    ...{ id: run.id, person: run.person, now: k.now(), memo: run.memo },
    target: run.question?.target ?? null,
    stopping,
    runs: runs.map(({ id, step, state, result, error }) => ({
      ...{ id, step: step ?? "", state, result, error },
    })),
  });
  if ("wait" in answer) {
    return pause(k, run, answer);
  }
  check(task, "output", answer.result);
  return end(k, run, answer);
}

const wordsOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Whether a try that didn't work can have changed nothing. */
const didNothing = ({ began, change }: Run, error: unknown): boolean =>
  error instanceof Refused || error instanceof Later || !(began && change);

/** How a run ends after a try that didn't work, or undefined when it gets another. */
function endedBy(k: Kernel, row: Run, error: unknown): "unknown" | "failed" | undefined {
  const last = error instanceof Refused || row.tries + 1 >= TRIES;
  if (!didNothing(row, error)) {
    return last || k.tasks.get(row.task)?.safeAgain !== true ? "unknown" : undefined;
  }
  return last ? "failed" : undefined;
}

/** The run after a try that didn't work, as it is when that is saved, and the line that says so. */
function leftBy(k: Kernel, row: Run, error: unknown): { readonly put: Run; readonly line: Line } {
  const now = at(k);
  const words = wordsOf(error);
  const state = endedBy(k, row, error);
  if (state !== undefined) {
    const said = state === "unknown" ? `${words} ${IN_DOUBT}` : words;
    // The words of a refusal are for whoever asked too.
    const outcome = error instanceof Refused ? words : null;
    return {
      put: over(row, state, now, { error: said }),
      line: lineOf(row, state, now, { error: said, outcome }),
    };
  }
  const next = again(row, at(k, error instanceof Later ? error.ms : 1000 * 2 ** row.tries), words);
  return {
    put: didNothing(row, error) ? unpassed(next) : next,
    line: lineOf(row, "retried", now, { error: words }),
  };
}

/**
 * What to do about a try that didn't work. One that did nothing, or does no harm twice, gets a few
 * more. Any other change may have happened, so a person has to look. That is judged as it is saved,
 * since a process that was only quiet may begin the change meanwhile.
 */
async function failed(
  k: Kernel,
  run: Run,
  error: unknown,
  still: (row: Run) => boolean = () => true,
): Promise<void> {
  await held(k, run, (row, parent) => {
    if (!still(row)) {
      return undefined;
    }
    const { put, line } = leftBy(k, row, error);
    const wake = parent !== undefined && isOver(put) ? [woken(parent, at(k))] : [];
    return { put: [put, ...wake], lines: [line] };
  });
}

/** Work whose process went quiet is done again only when that can't do harm. One that is back keeps it. */
export async function recover(k: Kernel): Promise<void> {
  for (const run of await k.store.cut([...k.tasks.keys()], at(k))) {
    await failed(k, run, new Error(CUT_OFF), ({ lease }) => lease === run.lease);
  }
}

/** The stores a worker of this process looks after, which then does the long work in them. */
export const attended = new WeakSet<WorkStore>();

/** The place each claimed run of a task with a room has, until it was performed. */
const places = new WeakMap<Run, () => void>();

type Which = (task: Task) => boolean;
const isShort: Which = ({ room }) => room === undefined;

/** One place in each room these tasks use, whichever of a room's tasks then has work. */
function placesFor(tasks: readonly Task[]): Map<Room, () => void> {
  const taken = new Map<Room, () => void>();
  for (const room of new Set(tasks.map((task) => task.room))) {
    const leave = room?.take();
    if (room !== undefined && leave !== undefined) {
      taken.set(room, leave);
    }
  }
  return taken;
}

/** Takes the run that has been due longest, of the tasks named here and in a place it may need. */
async function claimOf(
  k: Kernel,
  which: Which,
  only: string | undefined,
): Promise<Run | undefined> {
  const wanted = [...k.tasks.values()].filter(which);
  const taken = placesFor(wanted);
  const tasks = wanted.filter(({ room }) => room === undefined || taken.has(room));
  try {
    const run = await k.store.claim({
      ...(only === undefined ? {} : { only }),
      ...{ tasks: tasks.map(({ name }) => name), now: at(k) },
      ...{ holder: randomUUID(), lease: at(k, k.leaseMs) },
    });
    const room = run && k.tasks.get(run.task)?.room;
    if (run !== undefined && room !== undefined) {
      places.set(run, taken.get(room) ?? (() => undefined));
      taken.delete(room);
    }
    return run;
  } finally {
    for (const leave of taken.values()) {
      leave();
    }
  }
}

/**
 * Takes this run if it is due, or the one that has been due longest, of those this process can do.
 * Long work is left to the process's worker, where it has one.
 */
export const claim = async (k: Kernel, only?: string): Promise<Run | undefined> =>
  claimOf(k, (task) => isShort(task) || !attended.has(k.store), only);

/** The same for a worker, which takes only long work while its lanes are full. */
export const claimNext = async (k: Kernel, lanesFull: boolean): Promise<Run | undefined> =>
  claimOf(k, (task) => !(lanesFull && isShort(task)), undefined);

const NEVER = new AbortController().signal;

/** Moves a claimed run one step, keeping the claim while it does. */
export async function perform(k: Kernel, run: Run, stopping = NEVER): Promise<void> {
  const beat = setInterval(() => {
    k.store.renew(run.id, run.holder ?? "", at(k, k.leaseMs)).catch(() => undefined); // The lease then runs out, as it should.
  }, k.leaseMs / 3).unref();
  try {
    await attempt(k, run, stopping);
  } catch (error) {
    await failed(k, run, error);
  } finally {
    clearInterval(beat);
    places.get(run)?.();
  }
}

/** Does everything that is due now, one run at a time. Resolves with how many steps that was. */
export async function drain(k: Kernel): Promise<number> {
  await recover(k);
  let steps = 0;
  for (let run = await claim(k); run !== undefined; run = await claim(k)) {
    await perform(k, run);
    steps += 1;
  }
  return steps;
}

/** How long a caller waits for another process that has the run. */
const WAIT_MS = 30_000;

/** Moves one run as far as it goes now, here or in whichever process has it, and gives it back. */
export async function advance(k: Kernel, id: string): Promise<Run | undefined> {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const mine = await claim(k, id);
    if (mine !== undefined) {
      await perform(k, mine);
      continue;
    }
    const run = await k.store.read(id);
    const going = run?.state === "running" || run?.state === "ready";
    // Work this process can't do is left for one that can.
    if (!going || !k.tasks.has(run.task) || Date.now() > until) {
      return run;
    }
    await pauseFor(50);
  }
}
