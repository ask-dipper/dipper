// What a person does with work: start it, say yes or no, stop it, try it again, and settle one
// whose outcome is unknown.
import { randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import { inDoubt, lineOf, newRun, over, restarted, revived, waiting, woken } from "./moves.ts";
import {
  isAsking,
  isOver,
  MAX_NOTE_BYTES,
  type Happened,
  type Line,
  type Run,
  type WorkArtifact,
  type WorkState,
  type WorkStep,
} from "./schema.ts";
import type { Save, WorkStore } from "./store.ts";
import { at, barredFrom, questionOf, taskOf } from "./steps.ts";
import { Refused, type Caller, type Kernel, type Shown, type TaskName } from "./types.ts";

/** Whose work the caller acts on. The log still says it was them. */
const actsFor = (by: Caller): string => by.for ?? by.person;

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
  const person = want.as ?? actsFor(caller);
  if (!Value.Check(task.input, input)) {
    throw new Refused(`That isn't what ${task.name} takes.`);
  }
  if (allowed !== undefined && person !== actsFor(caller)) {
    throw new Refused("Only the person it runs as can let it go ahead.");
  }
  const why = await barredFrom(k, { person, input }, task);
  if (why !== undefined) {
    throw new Refused(why);
  }
  const { via } = caller;
  const askedBy = actsFor(caller);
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
  const asked = shown === undefined ? undefined : askedWith(run, shown, created);
  if (
    !(await k.store.add(asked?.put ?? run, [line, ...(asked === undefined ? [] : [asked.line])]))
  ) {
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
  if (run?.person !== actsFor(caller)) {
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
    if (row?.question?.seen !== seen || !isAsking(row) || row.person !== actsFor(by)) {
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
  const mine = run !== undefined && [run.person, run.askedBy].includes(actsFor(by));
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

/** Stops what came from something its owner deleted, and clears its words and data. */
export async function forgetFrom(k: Kernel, by: Caller, origin: string): Promise<void> {
  await stopAll(k, by, async () => k.store.from(origin), "What it came from was deleted.");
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
  if (run === undefined || !(run.person === actsFor(by) || (await isAdmin(k, by)))) {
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
          put: [over(row, state, at(k), { error })],
          lines: [lineOf(row, "settled", at(k), { by, outcome, error, because: note ?? null })],
        };
  });
  if (!saved) {
    throw new Refused("Its outcome is already known.");
  }
  await revive(k, by, run, "settled");
}

const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength;

function checkNote(body: string): void {
  if (body.trim() === "") {
    throw new Refused("A note cannot be empty.");
  }
  if (byteLength(body) > MAX_NOTE_BYTES) {
    throw new Refused(`Notes are limited to ${String(MAX_NOTE_BYTES)} bytes.`);
  }
}

function buildWork(
  prev: WorkState | null,
  patch: {
    readonly summary?: string | undefined;
    readonly steps?: readonly WorkStep[] | undefined;
    readonly artifacts?: readonly WorkArtifact[] | undefined;
  },
): WorkState | null {
  const next: WorkState = {
    ...(prev ?? {}),
    ...(patch.summary === undefined ? {} : { summary: patch.summary }),
    ...(patch.steps === undefined ? {} : { steps: [...patch.steps] }),
    ...(patch.artifacts === undefined ? {} : { artifacts: [...patch.artifacts] }),
  };
  return Object.keys(next).length === 0 ? null : next;
}

const allStepsDone = (steps: readonly WorkStep[] | undefined): boolean =>
  steps !== undefined && steps.length > 0 && steps.every(({ status }) => status === "done");

export interface OpenWant {
  readonly task: TaskName;
  readonly title: string;
  readonly key?: string | undefined;
  readonly origin?: string | undefined;
  readonly summary?: string | undefined;
  readonly steps?: readonly WorkStep[] | undefined;
  readonly artifacts?: readonly WorkArtifact[] | undefined;
  readonly note?: string | undefined;
}

function initialLines(
  run: Run,
  caller: Caller,
  now: string,
  note: string | undefined,
  doneNow: boolean,
): Line[] {
  return [
    lineOf(run, "started", now, { by: caller }),
    ...(note === undefined ? [] : [lineOf(run, "noted", now, { by: caller, body: note })]),
    ...(doneNow ? [lineOf(run, "done", now, { by: caller })] : []),
  ];
}

/** Opens a long-running interactive run parked in waiting until updated or completed. */
export async function openRun(k: Kernel, caller: Caller, want: OpenWant): Promise<string> {
  if (want.note !== undefined) {
    checkNote(want.note);
  }
  const now = at(k);
  const person = actsFor(caller);
  const base = newRun(
    {
      id: runId(want.key ?? randomUUID()),
      task: want.task,
      input: {},
      title: want.title,
      work: buildWork(null, want) ?? undefined,
      person,
      askedBy: person,
      via: caller.via,
      origin: want.origin,
    },
    now,
  );
  const doneNow = allStepsDone(want.steps);
  const run = doneNow ? over(base, "done", now) : waiting(base, { passed: true });
  if (!(await k.store.add(run, initialLines(run, caller, now, want.note, doneNow)))) {
    const there = await k.store.read(run.id);
    if (there?.task !== run.task || there.person !== person) {
      throw new Refused("Other work already has that key.");
    }
  }
  return run.id;
}

export interface WorkPatch {
  readonly title?: string | undefined;
  readonly summary?: string | undefined;
  readonly steps?: readonly WorkStep[] | undefined;
  readonly artifacts?: readonly WorkArtifact[] | undefined;
  readonly state?: "waiting" | "done" | "stopped" | undefined;
  readonly outcome?: string | undefined;
}

function transitionRun(
  row: Run,
  base: Run,
  patch: WorkPatch,
  caller: Caller,
  now: string,
): { readonly put: Run; readonly lines: readonly Line[] } {
  const target = patch.state ?? (allStepsDone(patch.steps) && !isOver(row) ? "done" : undefined);
  if (target === "done" || target === "stopped") {
    const ended = over(base, target, now);
    const outcome = patch.outcome ?? null;
    return { put: ended, lines: [lineOf(ended, target, now, { by: caller, outcome })] };
  }
  if (target === "waiting" && isOver(row)) {
    const reopened: Run = {
      ...base,
      state: "waiting",
      due: null,
      ended: null,
      error: null,
      stuck: false,
      updated: now,
    };
    return { put: reopened, lines: [lineOf(reopened, "retried", now, { by: caller })] };
  }
  return { put: { ...base, updated: now }, lines: [] };
}

/**
 * Updates a long-running run's title, structured state, and optional lifecycle state. Only openRun
 * titles a run. Any other ends by its own task, its person's answer or settle, never by this.
 */
export async function updateRun(
  k: Kernel,
  caller: Caller,
  id: string,
  patch: WorkPatch,
): Promise<void> {
  if ((await own(k, caller, id)).title === null) {
    throw new Refused("Only long-running work opened with run.start can be updated.");
  }
  const now = at(k);
  const saved = await k.store.change([id], (rows) => {
    const row = rows.get(id);
    if (row?.person !== actsFor(caller) || row.title === null) {
      return undefined;
    }
    const base: Run = {
      ...row,
      title: patch.title ?? row.title,
      work: buildWork(row.work, patch),
    };
    const { put, lines } = transitionRun(row, base, patch, caller, now);
    return { put: [put], lines };
  });
  if (!saved) {
    throw new Refused(NO_SUCH);
  }
}

/** Appends a short markdown note to a run's log. */
export async function noteRun(k: Kernel, caller: Caller, id: string, body: string): Promise<void> {
  checkNote(body);
  await own(k, caller, id);
  const now = at(k);
  const saved = await k.store.change([id], (rows) => {
    const row = rows.get(id);
    if (row?.person !== actsFor(caller)) {
      return undefined;
    }
    return {
      put: [{ ...row, updated: now }],
      lines: [lineOf(row, "noted", now, { by: caller, body })],
    };
  });
  if (!saved) {
    throw new Refused(NO_SUCH);
  }
}
