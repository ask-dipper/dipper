// What a person does with work: start it, say yes or no, stop it, try it again, settle one whose
// outcome is unknown, and take over one whose person has left.
import { randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import { inDoubt, lineOf, newRun, over, restarted, revived, woken } from "./moves.ts";
import { isOver, type Happened, type Run } from "./schema.ts";
import type { Save } from "./store.ts";
import { at, barredFrom, taskOf } from "./steps.ts";
import { Refused, type Caller, type Kernel, type TaskName } from "./types.ts";

const NO_SUCH = "You can see no such run.";

export interface Want {
  readonly task: TaskName;
  readonly input: unknown;
  /** The same key twice starts one run. */
  readonly key?: string;
  readonly origin?: string;
  /** Runs it as someone else, who is asked before anything runs. */
  readonly as?: string;
  /** The setting that lets a change go ahead unasked, such as an approval mode. Never from input. */
  readonly allowed?: string;
}

/** Starts work, and gives its id. Nothing runs yet. */
export async function start(k: Kernel, caller: Caller, want: Want): Promise<string> {
  const { input, key = randomUUID(), origin, allowed } = want;
  const task = taskOf(k, want.task);
  const person = want.as ?? caller.person;
  if (!Value.Check(task.input, input)) {
    throw new Refused(`That isn't what ${task.name} takes.`);
  }
  if (allowed !== undefined && person !== caller.person) {
    throw new Refused("Only the person it runs as can let it go ahead.");
  }
  const why = await barredFrom(k, { person, input }, task);
  if (why !== undefined) {
    throw new Refused(why);
  }
  return add(
    k,
    caller,
    newRun(
      {
        id: `r_${key}`,
        task: task.name,
        input,
        person,
        askedBy: caller.person,
        via: caller.via,
        origin,
        allowed,
      },
      at(k),
    ),
  );
}

async function add(k: Kernel, by: Caller, run: Run): Promise<string> {
  const { id, task, person, created, agreed: because } = run;
  const line = lineOf(run, "started", created, { by, because });
  if (!(await k.store.add(run, line))) {
    const there = await k.store.read(id);
    if (there?.task !== task || there.person !== person) {
      throw new Refused("Other work already has that key.");
    }
  }
  k.bell.ring();
  return id;
}

/** The run, for someone who may act on it as its person does. */
async function own(k: Kernel, caller: Caller, id: string): Promise<Run> {
  const run = await k.store.read(id);
  if (run?.person !== caller.person) {
    throw new Refused(NO_SUCH);
  }
  return run;
}

function mustBePerson({ via }: Caller, what: string): void {
  if (via !== "person") {
    throw new Refused(`Only a person can ${what}.`);
  }
}

export interface Reply {
  readonly yes: boolean;
  /** Names what the person was shown. */
  readonly seen: string;
  readonly note?: string;
}

/** A person's yes or no, to exactly what they were shown. */
export async function answer(k: Kernel, by: Caller, id: string, reply: Reply): Promise<void> {
  mustBePerson(by, "answer");
  const run = await own(k, by, id);
  const why = reply.yes ? await barredFrom(k, run, taskOf(k, run.task)) : undefined;
  if (why !== undefined) {
    throw new Refused(why);
  }
  const { yes, seen, note = null } = reply;
  const now = at(k);
  const saved = await k.store.change([id, ...(run.parent === null ? [] : [run.parent])], (runs) => {
    const row = runs.get(id);
    if (row?.question?.seen !== seen || row.person !== by.person) {
      return undefined;
    }
    const { words: shown, target } = row.question;
    const line = lineOf(row, yes ? "agreed" : "declined", now, {
      ...{ by, shown, seen, target, because: note },
    });
    return yes
      ? {
          put: [{ ...row, yes: seen, agreed: by.person, question: null, state: "ready", due: now }],
          lines: [line],
        }
      : {
          put: [
            over(row, "stopped", now, { error: "It was turned down." }),
            ...parentOf(runs, row, now),
          ],
          lines: [line],
        };
  });
  if (!saved) {
    throw new Refused("It was answered, or it changed, since you looked. Look again.");
  }
  k.bell.ring();
}

/** The run that started it, awake to look again. */
function parentOf(runs: ReadonlyMap<string, Run>, { parent }: Run, now: string): Run[] {
  const row = parent === null ? undefined : runs.get(parent);
  return row === undefined ? [] : [woken(row, now)];
}

/** A run and every run under it. */
async function family(k: Kernel, run: Run): Promise<Run[]> {
  const under = await Promise.all(
    (await k.store.children(run.id)).map(async (child) => family(k, child)),
  );
  return [run, ...under.flat()];
}

/** The runs above it, nearest first. */
async function above(k: Kernel, { parent }: Run): Promise<Run[]> {
  const run = parent === null ? undefined : await k.store.read(parent);
  return run === undefined ? [] : [run, ...(await above(k, run))];
}

/** Changes those of these runs that `work` has something for, each with its line. */
async function eachOf(
  k: Kernel,
  runs: readonly Run[],
  work: (row: Run) => { readonly put: Run; readonly line?: ReturnType<typeof lineOf> } | undefined,
): Promise<void> {
  await k.store.change(
    runs.map(({ id }) => id),
    (rows): Save => {
      const made = [...rows.values()].flatMap((row) => work(row) ?? []);
      return { put: made.map(({ put }) => put), lines: made.flatMap(({ line }) => line ?? []) };
    },
  );
  k.bell.ring();
}

const isAdmin = async (k: Kernel, { person }: Caller): Promise<boolean> =>
  (await k.person(person))?.admin === true;

/** Stops a run and all it started. A change under way may still land, so its outcome is unknown. */
export async function stop(k: Kernel, by: Caller, id: string, note?: string): Promise<void> {
  const run = await k.store.read(id);
  const mine = run !== undefined && [run.person, run.askedBy].includes(by.person);
  if (run === undefined || !(mine || (await isAdmin(k, by)))) {
    throw new Refused(NO_SUCH);
  }
  const open = async (): Promise<Run[]> => {
    const top = await k.store.read(id);
    return top === undefined ? [] : (await family(k, top)).filter((row) => !isOver(row));
  };
  // One that was busy may have started another as it was read, and can start no more once stopped.
  for (let left = await open(); left.length > 0; left = await open()) {
    await eachOf(k, left, (row) => {
      if (isOver(row)) {
        return undefined;
      }
      const state = inDoubt(row) ? "unknown" : "stopped";
      const error = state === "unknown" ? "It was stopped partway, so check what it did." : null;
      return {
        put: over(row, state, at(k), { error }),
        line: lineOf(row, state, at(k), { by, error, because: note ?? null }),
      };
    });
  }
  await wakeParent(k, run);
}

async function wakeParent(k: Kernel, { parent }: Run): Promise<void> {
  if (parent !== null) {
    await k.store.change([parent], (rows) => ({
      put: [...rows.values()].map((row) => woken(row, at(k))),
      lines: [],
    }));
  }
}

/** Carries on what stopped because of a run that is being tried or settled. */
async function revive(k: Kernel, by: Caller, run: Run, what: Happened): Promise<void> {
  await eachOf(k, await above(k, run), (row) =>
    row.state === "failed"
      ? { put: revived(row, at(k)), line: lineOf(row, what, at(k), { by }) }
      : { put: woken(row, at(k)) },
  );
}

const needsAnother = (run: Run): boolean => run.stuck || (isOver(run) && run.state !== "done");

/** Carries on from what didn't work. What was done stays done, and a change asks again. */
export async function retry(k: Kernel, by: Caller, id: string): Promise<void> {
  const run = await own(k, by, id);
  const runs = (await family(k, run)).filter(needsAnother);
  if (runs.length === 0) {
    throw new Refused("Nothing here needs another try.");
  }
  if (runs.some(({ state }) => state === "unknown")) {
    mustBePerson(by, "repeat a change that may have happened");
  }
  await eachOf(k, runs, (row) => {
    const { error, stuck } = row;
    return needsAnother(row)
      ? {
          put: stuck ? revived(row, at(k)) : restarted(row, at(k)),
          line: lineOf(row, "retried", at(k), { by, error }),
        }
      : undefined;
  });
  await revive(k, by, run, "retried");
}

/** A person looked, and says whether a change that was cut off had happened. */
export async function settle(
  k: Kernel,
  by: Caller,
  id: string,
  { happened, note }: { readonly happened: boolean; readonly note?: string },
): Promise<void> {
  mustBePerson(by, "settle this");
  const run = await k.store.read(id);
  if (run === undefined || !(run.person === by.person || (await isAdmin(k, by)))) {
    throw new Refused(NO_SUCH);
  }
  const state = happened ? "done" : "failed";
  const outcome = happened ? "It happened." : "It did not happen.";
  const saved = await k.store.change([id], (rows) => {
    const row = rows.get(id);
    return row?.state !== "unknown"
      ? undefined
      : {
          put: [over(row, state, at(k), { error: happened ? null : outcome })],
          lines: [lineOf(row, "settled", at(k), { by, outcome, because: note ?? null })],
        };
  });
  if (!saved) {
    throw new Refused("Its outcome is already known.");
  }
  await revive(k, by, run, "settled");
}

/** An admin carries on, as themselves, work whose person can no longer do it. */
export async function takeOver(k: Kernel, by: Caller, id: string): Promise<void> {
  mustBePerson(by, "take over work");
  const run = await k.store.read(id);
  if (run === undefined || !(await isAdmin(k, by))) {
    throw new Refused(NO_SUCH);
  }
  if (!run.stuck) {
    throw new Refused("Only work that is stuck can be taken over.");
  }
  const { person } = by;
  const why = await barredFrom(k, { ...run, person }, taskOf(k, run.task));
  if (why !== undefined) {
    throw new Refused(why);
  }
  const top = (await above(k, run)).at(-1) ?? run;
  await eachOf(k, await family(k, top), (row) => {
    if (isOver(row) || row.person !== run.person) {
      return undefined;
    }
    const because = `It ran as ${row.person}.`;
    // A question goes to whoever it now runs as, so it is put again.
    const mine = { ...row, person, yes: null };
    return {
      put: row.stuck || row.question !== null ? { ...revived(mine, at(k)), question: null } : mine,
      line: lineOf(mine, "taken_over", at(k), { by, because }),
    };
  });
}
