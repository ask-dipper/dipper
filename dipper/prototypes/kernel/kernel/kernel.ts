// The kernel: does a task as a person, now or later, and remembers what happened.
//
// It takes the next run that is due, moves it one step and lets go. Nothing is held while a run
// waits, so a wait of a week costs one row. It must never name a task, or import from outside this
// folder (test/kernel.test.ts checks both).
import { createHash, randomUUID } from "node:crypto";
import { Value } from "typebox/value";
import type { Db, Sql } from "./db.ts";
import * as store from "./store.ts";
import { Later, Refused } from "./types.ts";
import type { Answer, Call, Caller, Facts, Person, Question, Rules, Run, Start, Task, Thing } from "./types.ts";

const TRIES = 5;
const DAY = 86_400_000;
/** How long a question waits before the run stops. Under a week, so a weekly one can't pile up. */
const ASK_FOR = 6 * DAY;

export interface Kernel {
  readonly db: Db;
  readonly tasks: ReadonlyMap<string, Task>;
  readonly now: () => Date;
  /** How long a process may be silent before its work is taken from it. */
  readonly leaseMs: number;
  readonly rules?: Rules | undefined;
}

export async function kernel(
  db: Db,
  tasks: readonly Task[],
  { now = () => new Date(), leaseMs = 60_000, rules }: Partial<Pick<Kernel, "now" | "leaseMs" | "rules">> = {},
): Promise<Kernel> {
  for (const statement of store.SCHEMA) {
    await db.query(statement);
  }
  const byName = new Map(tasks.map((task) => [task.name, task]));
  if (byName.size !== tasks.length) {
    throw new Error("Two tasks have the same name.");
  }
  return { db, tasks: byName, now, leaseMs, rules };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const later = (k: Kernel, ms: number): Date => new Date(k.now().getTime() + ms);

/** Why this person may not do this task, or undefined when they may. */
function barred(person: Person | undefined, task: Task): string | undefined {
  if (person === undefined) {
    return "The person it runs as is no longer here.";
  }
  const { needs } = task;
  return needs === undefined || person.can.includes("*") || person.can.includes(needs)
    ? undefined
    : `${person.name} can't do ${task.name}. It needs ${needs}.`;
}

function taskOf(k: Kernel, name: string): Task {
  const task = k.tasks.get(name);
  if (task === undefined) {
    throw new Refused(`There is no task called ${name}.`);
  }
  return task;
}

/**
 * Starts a run as the caller. Who it is by is never input, so nobody can start one as someone else.
 * With `wake`, one with this id that is already there looks again, for when something new came in.
 */
export async function start(
  k: Kernel,
  caller: Caller,
  want: { readonly task: string; readonly input: unknown; readonly id?: string; readonly origin?: string; readonly wake?: boolean },
): Promise<string> {
  const why = barred(await store.person(k.db, caller.person), taskOf(k, want.task));
  if (why !== undefined) {
    throw new Refused(why);
  }
  const id = want.id ?? randomUUID();
  // An "always" is kept for an origin, so an agent can't claim one to skip a question.
  const origin = caller.via === "agent" ? null : (want.origin ?? null);
  const added = await store.add(k.db, { ...want, ...caller, id, origin }, k.now());
  if (!added && want.wake === true) {
    await mine(k, caller, id);
    await store.wake(k.db, id, k.now());
  }
  return id;
}

/** Takes the run that has been due longest. Any process may, and no two get the same one. */
async function claim(k: Kernel, holder: string): Promise<Run | undefined> {
  const [row] = await k.db.query(
    `UPDATE run SET state = 'running', holder = $1, lease = $2, poked = false
     WHERE id = (SELECT id FROM run WHERE state IN ('ready', 'waiting') AND due <= $3
                 ORDER BY due, seq LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [holder, later(k, k.leaseMs), k.now()],
  );
  return row as unknown as Run | undefined;
}

/** What to do with work whose process went quiet: do it again only when that can't do harm. */
async function recover(k: Kernel): Promise<void> {
  const cut = await k.db.query("SELECT * FROM run WHERE state = 'running' AND lease < $1", [k.now()]);
  for (const run of cut as unknown as (Run & { began: boolean; holder: string })[]) {
    const task = k.tasks.get(run.task);
    const nothing = !run.began || task === undefined || !task.changes;
    if ((nothing || task.safeAgain === true) && run.tries < TRIES) {
      await k.db.query(
        `UPDATE run SET state = 'ready', due = $3, holder = NULL, began = false, tries = tries + 1
         WHERE id = $1 AND holder = $2 AND state = 'running'`,
        [run.id, run.holder, k.now()],
      );
    } else {
      await end(k, run, run.holder, {
        state: nothing ? "failed" : "unknown",
        error: nothing
          ? `It was cut off ${String(TRIES)} times.`
          : "Dipper stopped partway, so this change may or may not have happened. Check before trying again.",
      });
    }
  }
}

/** Points that a run's input or result has at its siblings or its own runs, filled in. */
async function filled(sql: Sql, value: unknown, family: string): Promise<unknown> {
  if (Array.isArray(value)) {
    return Promise.all(value.map(async (each) => filled(sql, each, family)));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if ("$run" in value) {
    const { $run, path } = value as { $run: unknown; path?: string[] };
    return resultOf(sql, String($run), path ?? [], family);
  }
  const entries = Object.entries(value).map(
    async ([key, each]) => [key, await filled(sql, each, family)] as const,
  );
  return Object.fromEntries(await Promise.all(entries));
}

/** Only a run of the same family can be read, so an input can't point at a stranger's rows. */
async function resultOf(sql: Sql, id: string, path: readonly string[], parent: string): Promise<unknown> {
  const [row] = await sql.query(
    "SELECT state, result #> $3 AS part FROM run WHERE id = $1 AND parent = $2",
    [id, parent, [...path]],
  );
  if (row?.["state"] !== "done") {
    throw new Refused("It needs the result of a run that has none.");
  }
  return row["part"];
}

/** Whether this person may say yes to it. Nobody can approve what is done in their own name. */
async function mayAnswer(sql: Sql, id: string | null, run: Run, by: Question["by"]): Promise<boolean> {
  if (by === null) {
    return id === run.person;
  }
  const person = id === null || id === run.person ? undefined : await store.person(sql, id);
  return person !== undefined && by.every((each) => person.can.includes("*") || person.can.includes(each));
}

/** What the rules and the person say: a question to put first, or why it may go ahead now. */
async function decide(k: Kernel, sql: Sql, run: Run, task: Task, input: unknown): Promise<Question | string | null> {
  const facts = factsOf(task, input);
  const total = async (fact: string, days: number, per?: string): Promise<number> =>
    Number(facts[fact] ?? 0) +
    (await store.total(sql, task.name, fact, later(k, -days * DAY), run.id, [per ?? null, facts[per ?? ""]]));
  const act = { task: task.name, facts, caller: { person: run.person, via: run.via }, total };
  const verdict = await k.rules?.(act, async (kind, name, version) => store.thing(sql, kind, name, version));
  if (verdict?.then === "never") {
    throw new Refused(verdict.because);
  }
  const words = task.ask === undefined ? `${task.about} (${task.name})` : task.ask(input as never);
  if (verdict?.then === "go" || (verdict === undefined && words === undefined)) {
    return verdict?.because ?? null;
  }
  const { by, because } = verdict?.then === "ask" ? verdict : { by: null, because: null };
  const question = { words: words ?? task.about, by, because };
  const seen = createHash("sha256").update(store.json([task.name, question.words, input, by])).digest("hex").slice(0, 16);
  if (run.yes === seen && (await mayAnswer(sql, run.agreed, run, by))) {
    return because;
  }
  const allowed = await sql.query(
    "SELECT 1 FROM permission WHERE person = $1 AND origin = $2 AND task = $3 AND target = $4",
    [run.person, run.origin, task.name, targetOf(task, input)],
  );
  return by === null && allowed.length > 0 ? "You said always." : { ...question, seen };
}

/**
 * Asks, or marks that it begins, in one save. From here a change may have happened, so work that is
 * cut off is not simply done again. Changes of one kind go through here one at a time, so two at
 * once can't both fit under one limit.
 */
async function begin(k: Kernel, run: Run, holder: string, task: Task, input: unknown): Promise<boolean> {
  return k.db.tx(async (sql) => {
    let because: string | null = null;
    const touches = [...(task.touches?.(input as never) ?? [])].sort();
    if (task.changes) {
      for (const each of [task.name, ...touches]) {
        await sql.query("SELECT pg_advisory_xact_lock(hashtext($1))", [each]);
      }
      if (touches.length > 0 && (await store.busy(sql, touches, run.id))) {
        await sql.query(
          "UPDATE run SET state = 'ready', due = $3, holder = NULL, lease = NULL WHERE id = $1 AND holder = $2 AND ended IS NULL",
          [run.id, holder, later(k, 1000)],
        );
        return false;
      }
      const decided = await decide(k, sql, run, task, input);
      if (typeof decided === "object" && decided !== null) {
        await sql.query(
          `UPDATE run SET state = 'waiting', question = $3, yes = NULL, agreed = NULL, facts = $5, due = $4, holder = NULL, lease = NULL
           WHERE id = $1 AND holder = $2 AND ended IS NULL`,
          [run.id, holder, store.json(decided), later(k, task.askFor ?? ASK_FOR), store.json(factsOf(task, input))],
        );
        // Whatever it is part of may want to say so, or do something else meanwhile. Nearest first.
        for (let { parent } = run; parent !== null; parent = (await store.runOf(sql, parent))?.parent ?? null) {
          await store.wake(sql, parent, k.now());
        }
        return false;
      }
      because = decided;
    }
    const once = task.once?.(input as never) ?? null;
    if (once !== null && (await store.doneOnce(sql, task.name, once, run.id))) {
      throw new Refused(`${once} was already done, or may have been.`);
    }
    const mine = await sql.query(
      `UPDATE run SET began = true, question = NULL, because = $3, facts = $4, once = $5, touches = $8,
         acted = CASE WHEN $6 THEN coalesce(acted, $7) END
       WHERE id = $1 AND holder = $2 AND ended IS NULL RETURNING id`,
      [run.id, holder, because, task.changes ? store.json(factsOf(task, input)) : null, once, task.changes, k.now(), store.json(touches)],
    );
    return mine.length > 0;
  });
}

const factsOf = (task: Task, input: unknown): Facts => task.facts?.(input as never) ?? {};
const targetOf = (task: Task, input: unknown): string => task.target?.(input as never) ?? "";

type Outcome =
  | { readonly state: "done"; readonly result: unknown; readonly start?: readonly Start[] | undefined }
  | { readonly state: "failed" | "unknown" | "stopped"; readonly error: string; readonly no?: string };

/** Ends a run, tells its parent, and drops what its own runs gave once nothing can need it. */
async function end(k: Kernel, run: Run, holder: string | null, outcome: Outcome): Promise<void> {
  await k.db.tx(async (sql) => {
    const given = "result" in outcome ? store.json(outcome.result) : null;
    const rows = await sql.query(
      `UPDATE run SET state = $3, result = $4, error = $5, ended = $6, no = $7, due = NULL, holder = NULL, lease = NULL, question = NULL
       WHERE id = $1 AND holder IS NOT DISTINCT FROM $2 AND ended IS NULL RETURNING id`,
      [run.id, holder, outcome.state, given, "error" in outcome ? outcome.error : null, k.now(), "no" in outcome ? outcome.no : null],
    );
    // Someone else has it now, or it was stopped while it worked. What this process found is dropped.
    if (rows.length === 0) {
      return;
    }
    if (outcome.state === "done") {
      await sql.query("UPDATE run SET result = NULL, input = 'null', memo = NULL WHERE parent = $1", [run.id]);
      const { person, via, origin } = run;
      for (const { step, task, input } of outcome.start ?? []) {
        await store.add(sql, { id: step, task, input, person, via, origin }, k.now());
      }
    }
    if (run.parent !== null) {
      await store.wake(sql, run.parent, k.now());
    }
  });
}

/** Keeps what it waits for and starts its runs, in one save. */
async function pause(k: Kernel, run: Run, holder: string, answer: Extract<Answer, { wait: Wait }>): Promise<void> {
  const { until, runs } = answer.wait;
  if (until === undefined && runs === undefined) {
    throw new Refused(`${run.task} waits for nothing.`);
  }
  await k.db.tx(async (sql) => {
    const families = [];
    for (const id of answer.drop ?? []) {
      families.push(await lockFamily(sql, id));
    }
    const mine = await sql.query(
      `UPDATE run SET state = 'waiting', holder = NULL, lease = NULL, began = false, tries = 0, memo = $3,
         due = CASE WHEN poked AND $5 THEN $6 ELSE $4::timestamptz END
       WHERE id = $1 AND holder = $2 AND ended IS NULL RETURNING id`,
      [run.id, holder, store.json(answer.memo ?? run.memo), until ?? null, runs === true, k.now()],
    );
    if (mine.length === 0) {
      return;
    }
    for (const family of families) {
      const [top] = family.slice(-1);
      if (top?.parent === run.id && family.every(({ acted }) => acted === null)) {
        await stopFamily(sql, k, top.id, "Withdrawn.");
      }
    }
    for (const { step, task, input } of answer.start ?? []) {
      const { person, via, origin } = run;
      await store.add(sql, { id: randomUUID(), task, input, person, via, origin, parent: run.id, step }, k.now());
    }
  });
}
type Wait = Extract<Answer, { wait: unknown }>["wait"];

/** One attempt: check, ask if it must, do it, and keep what came of it. */
async function attempt(k: Kernel, run: Run, holder: string): Promise<void> {
  // A question nobody answered in time, since only that makes a run with one due.
  if (run.question !== null && run.yes === null) {
    return end(k, run, holder, { state: "stopped", error: "Nobody answered its question in time." });
  }
  const task = taskOf(k, run.task);
  const why = barred(await store.person(k.db, run.person), task);
  if (why !== undefined) {
    throw new Refused(why);
  }
  const input = run.parent === null ? run.input : await filled(k.db, run.input, run.parent);
  check(task, "input", input);
  if (!(await begin(k, run, holder, task, input))) {
    return;
  }
  const answer = await task.run(input as never, await callOf(k, run));
  if ("wait" in answer) {
    return pause(k, run, holder, answer);
  }
  const result = await filled(k.db, answer.result, run.id);
  check(task, "output", result);
  return end(k, run, holder, { state: "done", result, start: answer.start });
}

function check(task: Task, side: "input" | "output", value: unknown): void {
  if (!Value.Check(task[side], value)) {
    const [first] = Value.Errors(task[side], value);
    const where = first?.instancePath ? ` at ${first.instancePath}` : "";
    const what = `${task.name}: the ${side} is the wrong shape${where}: ${first?.message ?? "not allowed"}.`;
    throw side === "input" ? new Refused(what) : new Error(what);
  }
}

async function callOf(k: Kernel, run: Run): Promise<Call> {
  return {
    id: run.id,
    person: run.person,
    now: k.now(),
    memo: run.memo,
    runs: await store.childrenOf(k.db, run.id),
    result: async (id, path) => resultOf(k.db, id, path, run.id),
    thing: async (kind, name, version) => store.thing(k.db, kind, name, version),
    things: async (kind) => store.things(k.db, kind),
    past: async (task, days) => store.past(k.db, task, later(k, -days * DAY)),
    save: async (want, after) => draft(k, run.via === "person" ? run.person : `Dipper for ${run.person}`, want, after),
    publish: async (kind, name, version) => publish(k, kind, name, version),
  };
}

/** A read, or a change that is safe again, gets a few tries. Any other failed change may have happened. */
async function failed(k: Kernel, run: Run, holder: string, error: unknown): Promise<void> {
  const task = k.tasks.get(run.task);
  const [now] = await k.db.query("SELECT began FROM run WHERE id = $1 AND holder = $2", [run.id, holder]);
  const again = task !== undefined && (!task.changes || task.safeAgain === true || now?.["began"] === false);
  // Out of tries, a change may still have got partway, so only one that says no is sure to have failed.
  const nothing = task?.changes !== true || now?.["began"] === false || error instanceof Later;
  if (error instanceof Refused || (nothing && run.tries + 1 >= TRIES)) {
    return end(k, run, holder, { state: "failed", error: messageOf(error) });
  }
  if (!again || run.tries + 1 >= TRIES) {
    return end(k, run, holder, {
      state: "unknown",
      error: `${messageOf(error)} The change may or may not have happened. Check before trying again.`,
    });
  }
  const wait = error instanceof Later ? error.ms : 1000 * 2 ** run.tries;
  await k.db.query(
    `UPDATE run SET state = 'ready', due = $3, error = $4, tries = tries + 1, began = false, holder = NULL, lease = NULL,
       acted = CASE WHEN $5 THEN NULL ELSE acted END
     WHERE id = $1 AND holder = $2 AND ended IS NULL`,
    // Told to come back later, it did nothing yet, so it uses up no limit.
    [run.id, holder, later(k, wait), messageOf(error), error instanceof Later],
  );
}

/** Moves one due run one step. False when there is nothing to do. */
export async function step(k: Kernel): Promise<boolean> {
  await recover(k);
  const holder = randomUUID();
  const run = await claim(k, holder);
  if (run === undefined) {
    return false;
  }
  // A long read keeps its lease while its process lives.
  const beat = setInterval(() => {
    k.db
      .query("UPDATE run SET lease = $3 WHERE id = $1 AND holder = $2", [run.id, holder, later(k, k.leaseMs)])
      .catch(() => undefined); // The lease then runs out, which is what should happen.
  }, k.leaseMs / 3).unref();
  try {
    await attempt(k, run, holder);
  } catch (error) {
    await failed(k, run, holder, error);
  } finally {
    clearInterval(beat);
  }
  return true;
}

/** Does everything that is due now, then stops. */
export async function settle(k: Kernel): Promise<void> {
  while (await step(k));
}

/** Keeps going until told to stop. Several lanes, so a slow run holds up no other. */
export async function work(
  k: Kernel,
  { signal, lanes = 4, everyMs = 500, onError }: {
    readonly signal: AbortSignal;
    readonly lanes?: number;
    readonly everyMs?: number;
    readonly onError: (error: unknown) => void;
  },
): Promise<void> {
  const lane = async (): Promise<void> => {
    while (!signal.aborted) {
      const busy = await step(k).catch((error: unknown) => {
        onError(error);
        return false;
      });
      if (!busy) {
        await new Promise((resolve) => setTimeout(resolve, everyMs));
      }
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
}

/** The questions this person can answer: their own, and those the rules send to someone like them. */
export async function questions(k: Kernel, person: string): Promise<Run[]> {
  const open = (await k.db.query(
    "SELECT * FROM run WHERE state = 'waiting' AND question IS NOT NULL ORDER BY seq",
  )) as unknown as Run[];
  const mine = await Promise.all(open.map(async (run) => mayAnswer(k.db, person, run, run.question?.by ?? null)));
  return open.filter((_run, index) => mine[index]);
}

/** A person's yes or no, to exactly what they were shown. */
export async function answer(
  k: Kernel,
  caller: Caller,
  id: string,
  want: { readonly yes: boolean; readonly seen: string; readonly always?: boolean; readonly note?: string },
): Promise<void> {
  const run = await store.runOf(k.db, id);
  const question = run?.state === "waiting" ? run.question : null;
  if (run === undefined || question === null || !(await mayAnswer(k.db, caller.person, run, question.by))) {
    throw new Refused("There is no question here for you.");
  }
  if (caller.via !== "person") {
    throw new Refused("Only a person can answer.");
  }
  if (question.seen !== want.seen) {
    throw new Refused("It changed since you looked. Look again.");
  }
  if (!want.yes) {
    const who = (await store.person(k.db, caller.person))?.name;
    return end(k, run, null, { state: "stopped", error: `${who ?? "Someone"} said no.${want.note ? ` ${want.note}` : ""}`, no: caller.person });
  }
  const task = taskOf(k, run.task);
  await k.db.tx(async (sql) => {
    // An "always" is only ever for your own. Someone else's yes is for this one.
    if (want.always === true && question.by === null && run.origin !== null) {
      const input = run.parent === null ? run.input : await filled(sql, run.input, run.parent);
      await sql.query("INSERT INTO permission VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [
        run.person, run.origin, run.task, targetOf(task, input), k.now(),
      ]);
    }
    await sql.query(
      `UPDATE run SET yes = $2, agreed = $4, state = 'ready', due = $3
       WHERE id = $1 AND state = 'waiting' AND question->>'seen' = $2`,
      [id, want.seen, k.now(), caller.person],
    );
  });
}

const FAMILY = `WITH RECURSIVE family AS (
  SELECT id FROM run WHERE id = $1 UNION ALL SELECT run.id FROM run JOIN family ON run.parent = family.id)`;

/** Holds a run and all it started, last started first, the order in which runs end. So nothing jams. */
async function lockFamily(sql: Sql, id: string): Promise<Pick<Run, "id" | "parent" | "acted">[]> {
  return (await sql.query(
    `${FAMILY} SELECT id, parent, acted FROM run WHERE id IN (SELECT id FROM family) ORDER BY seq DESC FOR UPDATE`, [id],
  )) as unknown as Pick<Run, "id" | "parent" | "acted">[];
}

async function stopFamily(sql: Sql, k: Kernel, id: string, why: string): Promise<void> {
  await sql.query(
    `${FAMILY} UPDATE run SET error = $2, state = CASE WHEN state = 'running' AND acted IS NOT NULL THEN 'unknown' ELSE 'stopped' END, ended = $3, due = NULL, holder = NULL, lease = NULL, question = NULL
     WHERE id IN (SELECT id FROM family) AND ended IS NULL`,
    [id, why, k.now()],
  );
}

async function mine(k: Kernel, caller: Caller, id: string): Promise<Run> {
  const run = await store.runOf(k.db, id);
  if (run?.person !== caller.person) {
    throw new Refused("You have no such run.");
  }
  return run;
}

/** Stops a run and all it started. A change on its way out may still land, so that one is unknown. */
export async function stop(k: Kernel, caller: Caller, id: string): Promise<void> {
  const run = await mine(k, caller, id);
  await k.db.tx(async (sql) => {
    await lockFamily(sql, id);
    await stopFamily(sql, k, id, "You stopped it.");
    if (run.parent !== null) {
      await store.wake(sql, run.parent, k.now());
    }
  });
}

const ABOVE = `WITH RECURSIVE above AS (
  SELECT parent AS id FROM run WHERE id = $1 UNION ALL SELECT run.parent FROM run JOIN above ON run.id = above.id)`;

/** What stopped because of this run looks again. */
async function revive(k: Kernel, sql: Sql, id: string): Promise<void> {
  await sql.query(
    `${ABOVE} UPDATE run SET state = 'ready', due = $2, error = NULL, ended = NULL, tries = 0, began = false
     WHERE id IN (SELECT id FROM above) AND state = 'failed'`,
    [id, k.now()],
  );
}

/** Carries on from what failed. What was done stays done. Only a person can repeat an unsure change. */
export async function retry(k: Kernel, caller: Caller, id: string): Promise<void> {
  if (caller.via !== "person") {
    throw new Refused("Only a person can try again.");
  }
  await mine(k, caller, id);
  await k.db.tx(async (sql) => {
    await sql.query(
      `${FAMILY} UPDATE run SET state = 'ready', due = $2, error = NULL, ended = NULL, tries = 0, began = false, yes = NULL, agreed = NULL, no = NULL, acted = NULL
       WHERE id IN (SELECT id FROM family) AND state IN ('failed', 'unknown', 'stopped')`,
      [id, k.now()],
    );
    await revive(k, sql, id);
  });
}

/** A person checked an unsure change, and it did happen. What was waiting on it carries on. */
export async function happened(k: Kernel, caller: Caller, id: string, result: unknown): Promise<void> {
  const run = await mine(k, caller, id);
  if (caller.via !== "person" || run.state !== "unknown") {
    throw new Refused("Only a person can settle this, and only while it is unsure.");
  }
  check(taskOf(k, run.task), "output", result);
  await k.db.tx(async (sql) => {
    await sql.query("UPDATE run SET state = 'done', result = $2, error = NULL WHERE id = $1 AND state = 'unknown'", [
      id, store.json(result),
    ]);
    await revive(k, sql, id);
  });
}

/** Saves a new version nobody uses yet. It remembers which published one it was started from. */
export async function draft(
  k: Kernel, by: string, want: Pick<Thing, "kind" | "name" | "body">, after?: number,
): Promise<number> {
  return k.db.tx(async (sql) => {
    const [last] = await sql.query(
      "SELECT version, by, body = $3::jsonb AS same FROM thing WHERE kind = $1 AND name = $2 ORDER BY version DESC LIMIT 1",
      [want.kind, want.name, store.json(want.body)],
    );
    if (after !== undefined && Number(last?.["version"] ?? 0) !== after) {
      // The same save again, after its process died, is not someone else's.
      if (last?.["same"] === true && last["by"] === by) return Number(last["version"]);
      throw new Refused(`${String(last?.["by"])} changed ${want.name} since you looked. Look again.`);
    }
    const basis = (await store.thing(sql, want.kind, want.name))?.version ?? null;
    const [row] = await sql.query(
      `INSERT INTO thing (kind, name, version, body, by, basis, at)
       SELECT $1::text, $2::text, coalesce(max(version), 0) + 1, $3::jsonb, $4::text, $5::int, $6::timestamptz
       FROM thing WHERE kind = $1 AND name = $2 RETURNING version`,
      [want.kind, want.name, store.json(want.body), by, basis, k.now()],
    );
    return Number(row?.["version"]);
  });
}

/** Makes a version the one in use, unless someone published another since it was started. */
export async function publish(k: Kernel, kind: string, name: string, version: number): Promise<void> {
  await k.db.tx(async (sql) => {
    // Two at once: the second waits here, then sees what the first published.
    await sql.query("SELECT 1 FROM thing WHERE kind = $1 AND name = $2 FOR UPDATE", [kind, name]);
    const [now, next] = [await store.thing(sql, kind, name), await store.thing(sql, kind, name, version)];
    if (next === undefined) {
      throw new Refused(`There is no version ${String(version)} of ${name}.`);
    }
    if ((now?.version ?? null) !== next.basis) {
      throw new Refused(`${now?.by ?? "Someone"} published ${name} after you started. Look at theirs first.`);
    }
    await sql.query("UPDATE thing SET published = (version = $3) WHERE kind = $1 AND name = $2", [kind, name, version]);
  });
}
