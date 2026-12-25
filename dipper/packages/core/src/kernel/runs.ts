// What a person does with work: start it, say yes or no, stop it, try it again, settle one whose
// outcome is unknown, and take over one whose person has left.
import { randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import { inDoubt, lineOf, newRun, over, restarted, revived, waiting, woken } from "./moves.ts";
import { isAsking, isOver, type Happened, type Line, type Run } from "./schema.ts";
import type { Save, WorkStore } from "./store.ts";
import { at, barredFrom, questionOf, taskOf } from "./steps.ts";
import { Refused, type Caller, type Kernel, type Shown, type TaskName } from "./types.ts";
import { mayAgree } from "./weigh.ts";

const NO_SUCH = "You can see no such run.";

export interface Want {
  readonly task: TaskName;
  readonly input: unknown;
  /** The same key twice starts one run. */
  readonly key?: string;
  readonly origin?: string;
  /** Runs it as someone else, who is asked before anything runs. */
  readonly as?: string;
  /** What its person has been shown already, so it asks that at once. */
  readonly shown?: Shown;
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
  const { via, person: askedBy } = caller;
  const about = { task: task.name, input, person, askedBy, via, origin, allowed };
  return add(k, caller, newRun({ id: runId(key), ...about }, at(k)), want.shown);
}

/** The id of the run that a key starts. */
export const runId = (key: string): string => `r_${key}`;
/** The key that a run was started with. */
export const keyOf = (id: string): string => id.slice(runId("").length);

async function add(k: Kernel, by: Caller, run: Run, shown: Shown | undefined): Promise<string> {
  const { id, task, person, created, agreed: because } = run;
  const line = lineOf(run, "started", created, { by, because });
  const asks = shown === undefined ? undefined : askedWith(run, shown, created);
  const lines = asks === undefined ? [line] : [line, asks.line];
  if (!(await k.store.add(asks?.put ?? run, lines))) {
    const there = await k.store.read(id);
    if (there?.task !== task || there.person !== person) {
      throw new Refused("Other work already has that key.");
    }
  }
  k.bell.ring();
  return id;
}

/** The run with this put to its person, and the line that says so. */
function askedWith(run: Run, shown: Shown, now: string): { put: Run; line: Line } {
  const question = questionOf(run, shown);
  const { words, seen, target } = question;
  return {
    put: waiting(run, { question, yes: null, agreed: null }),
    line: lineOf(run, "asked", now, { shown: words, seen, target }),
  };
}

/** Puts what it would do now to its person, in place of what they were shown before. */
export async function askAgain(k: Kernel, id: string, shown: Shown): Promise<void> {
  await eachOf(k, await k.store.read(id).then((run) => (run === undefined ? [] : [run])), (row) =>
    isAsking(row) ? askedWith(row, shown, at(k)) : undefined,
  );
}

/** The run, for someone who may act on it as its person does. */
async function own(k: Kernel, caller: Caller, id: string): Promise<Run> {
  const run = await k.store.read(id);
  if (run?.person !== caller.person) {
    throw new Refused(NO_SUCH);
  }
  return run;
}

/** The run, for whoever its open question is for. */
async function asked(k: Kernel, caller: Caller, id: string): Promise<Run> {
  const run = await k.store.read(id);
  const by = run?.question?.by;
  if (run === undefined || by === undefined) {
    return own(k, caller, id);
  }
  if (!mayAgree(run, by, caller.person, await k.person(caller.person))) {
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
  const run = await asked(k, by, id);
  // Work this process can't do is checked where it can be done, before anything runs.
  const task = k.tasks.get(run.task);
  const why = reply.yes && task !== undefined ? await barredFrom(k, run, task) : undefined;
  if (why !== undefined) {
    throw new Refused(why);
  }
  const { yes, seen, note = null } = reply;
  const now = at(k);
  const saved = await k.store.change([id, ...(run.parent === null ? [] : [run.parent])], (runs) => {
    const row = runs.get(id);
    if (row?.question?.seen !== seen || !isAsking(row) || row.person !== run.person) {
      return undefined;
    }
    const { words: shown, target } = row.question;
    const line = lineOf(row, yes ? "agreed" : "declined", now, {
      ...{ by, shown, seen, target, because: note },
    });
    return yes
      ? {
          put: [{ ...row, yes: seen, agreed: by.person, state: "ready", due: now }],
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
  work: (row: Run) => { readonly put: Run; readonly line?: Line } | undefined,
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

const NOT_THEIRS =
  "This runs only as its own person. Give them their access back so they can try again, or cancel it.";

const isAdmin = async (k: Kernel, { person }: Caller): Promise<boolean> =>
  (await k.person(person))?.admin === true;

/** Stops these and all they started. A change under way may still land, so its outcome is unknown. */
async function stopAll(
  k: Kernel,
  by: Caller,
  tops: () => Promise<readonly Run[]>,
  note: string | null,
): Promise<void> {
  const open = async (): Promise<Run[]> =>
    (await Promise.all((await tops()).map(async (top) => family(k, top))))
      .flat()
      .filter((row) => !isOver(row));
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
        line: lineOf(row, state, at(k), { by, error, because: note }),
      };
    });
  }
}

/** Stops a run, for its person, whoever asked for it, or an admin. */
export async function stop(k: Kernel, by: Caller, id: string, note?: string): Promise<void> {
  const run = await k.store.read(id);
  const mine = run !== undefined && [run.person, run.askedBy].includes(by.person);
  if (run === undefined || !(mine || (await isAdmin(k, by)))) {
    throw new Refused(NO_SUCH);
  }
  const top = async (): Promise<Run[]> => {
    const row = await k.store.read(id);
    return row === undefined ? [] : [row];
  };
  await stopAll(k, by, top, note ?? null);
  await wakeParent(k, run);
}

/** Stops what came from something that has changed, for a caller that has checked who may change it. */
export async function stopFrom(k: Kernel, by: Caller, origin: string, note: string): Promise<void> {
  await stopAll(k, by, async () => k.store.from(origin), note);
}

/** Stops what came from something its owner deleted, and clears its words and data. */
export async function forgetFrom(k: Kernel, by: Caller, origin: string): Promise<void> {
  await stopFrom(k, by, origin, "What it came from was deleted.");
  await k.store.clear(origin);
}

/** Notes that admins know this work needs someone, so they are told once. */
export async function told(k: Kernel, id: string): Promise<void> {
  await k.store.change([id], (rows) => ({
    lines: [...rows.values()].map((row) => lineOf(row, "told", at(k))),
  }));
}

/** Has these look again now, because what they waited for has moved on. */
export async function wake(store: WorkStore, ids: readonly string[], now: string): Promise<void> {
  await store.change(ids, (rows) => ({
    put: [...rows.values()].map((row) => woken(row, now)),
    lines: [],
  }));
}

async function wakeParent(k: Kernel, { parent }: Run): Promise<void> {
  if (parent !== null) {
    await wake(k.store, [parent], at(k));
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
  const error = happened ? null : outcome;
  const saved = await k.store.change([id], (rows) => {
    const row = rows.get(id);
    return row?.state !== "unknown"
      ? undefined
      : {
          put: [{ ...over(row, state, at(k), { error }), acted: happened ? row.acted : null }],
          lines: [lineOf(row, "settled", at(k), { by, outcome, error, because: note ?? null })],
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
  const top = (await above(k, run)).at(-1) ?? run;
  const moves = (row: Run): boolean => !isOver(row) && row.person === run.person;
  const all = (await family(k, top)).filter(moves);
  // What it is part of goes with it, so all of that must be work an admin may do.
  for (const row of all) {
    const task = k.tasks.get(row.task);
    const why = task === undefined ? NOT_THEIRS : await barredFrom(k, { ...row, person }, task);
    if (why !== undefined) {
      throw new Refused(why);
    }
  }
  await eachOf(k, all, (row) => {
    if (!moves(row)) {
      return undefined;
    }
    const because = `It ran as ${row.person}.`;
    // A question goes to whoever it now runs as, so it is put again.
    const mine = { ...row, person, yes: null };
    return {
      put: row.stuck || isAsking(row) ? { ...revived(mine, at(k)), question: null } : mine,
      line: lineOf(mine, "taken_over", at(k), { by, because }),
    };
  });
}
