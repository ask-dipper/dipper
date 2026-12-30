// One scenario for the routine store, which the stack test plays against Postgres.
import type { CheckRun, RoutineCheck, SavedStanding } from "./checks/schema.ts";
import type { RoutineRun } from "./schema.ts";
import { memoOf, originOf, withRuns } from "./history.ts";
import { CHECK_TASK, ROUTINE_TASK, type RoutineMemo, type StoredRoutine } from "./schema.ts";
import type { RoutineStore, RoutineTable } from "./store.ts";
import { newRun, over, waiting } from "../kernel/moves.ts";
import { runId, wake } from "../kernel/runs.ts";
import type { WorkStore } from "../kernel/store.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const B_MADE = "2026-11-18T12:00:01.000Z";
const DONE_AT = "2026-11-19T16:00:00.000Z";

function routine(
  id: string,
  owner: string,
  createdAt: string,
  extra: Partial<StoredRoutine> = {},
): StoredRoutine {
  return {
    id,
    owner,
    name: `Routine ${id}`,
    kind: "recurring",
    schedule: "0 9 * * *",
    runAt: null,
    prompt: "Summarize weekly orders.",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation: null,
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt,
    updatedAt: createdAt,
    ...extra,
  };
}

/** A routine with only a check on orders, which people call an alert. */
export function alertRoutine(
  id: string,
  owner: string,
  createdAt: string,
  extra: Partial<StoredRoutine> = {},
): StoredRoutine & { readonly check: RoutineCheck } {
  const check: RoutineCheck = {
    query: { measures: ["orders.count"] },
    sql: "SELECT orders_count AS value, orders_count < 10 AS triggered FROM result",
    ...{ channel: "email", note: null, options: {}, app: null },
  };
  return { ...routine(id, owner, createdAt, { prompt: null, ...extra }), check };
}

const FAILED_CHECK: CheckRun = {
  ...{ at: "2026-11-19T14:00:00.000Z", outcome: "failed", row: null, asOf: null },
  ...{ error: "Cube failed (500)", sent: false },
};

/** Keeps a run of the routine's check as the kernel does once it is over. */
export async function addCheckRun(work: WorkStore, id: string, run: CheckRun): Promise<void> {
  const by = { person: SAM, askedBy: SAM, via: "clock" } as const;
  const about = { id: runId(`check:${id}:${run.at}`), task: CHECK_TASK, origin: originOf(id) };
  const started = newRun({ ...about, ...by, input: { routine: id, at: run.at } }, run.at);
  const result = { run, stopped: null, message: run.sent };
  await work.add(over(started, "done", run.at, { result }), []);
}

/** One that runs a task, with no prompt. */
const TASK = { name: "command:query.run", input: { measures: ["orders.cost"], limit: 3 } };
const PLAIN = { prompt: null, task: TASK };

const aCreated = routine("a", SAM, "2026-11-18T12:00:00.000Z", {
  kind: "one_off",
  schedule: null,
  runAt: "2026-11-19T14:00:00.000Z",
  prompt: null,
  skill: "weekly-review",
  skillInputs: { range: "7 days" },
  conversation: "conv-1",
});

const run1: RoutineRun = {
  at: "2026-11-18T14:00:00.000Z",
  outcome: "ran",
  summary: "100% check _ ok",
  error: null,
  conversation: "conv-1",
  costUsd: 0.25,
};

const run2: RoutineRun = {
  at: "2026-11-19T14:00:00.000Z",
  outcome: "failed",
  summary: null,
  error: "Cube failed (500)",
  conversation: "conv-1",
  costUsd: 0.5,
};

/** A run of the kernel's that ended as this one did. */
async function addRun(work: WorkStore, id: string, run: RoutineRun): Promise<void> {
  const { at } = run;
  const input = { routine: id, at };
  const by = { person: SAM, askedBy: SAM, via: "clock" } as const;
  const key = runId(`routine:${id}:${at}`);
  const started = newRun({ id: key, task: ROUTINE_TASK, input, ...by, origin: originOf(id) }, at);
  await work.add(over(started, "done", at, { result: run }), []);
}

async function seedRoutines(store: RoutineStore, work: WorkStore): Promise<void> {
  await store.create(routine("b", SAM, B_MADE));
  await store.create(aCreated);
  await store.create(routine("c", MAYA, "2026-11-18T12:00:02.000Z", PLAIN));
  await addRun(work, "a", run1);
  await addRun(work, "a", run2);
}

async function editRoutines(store: RoutineStore): Promise<void> {
  await store.setConversation("b", "conv-b");
  const settings = { ...aCreated, name: "Renamed", updatedAt: "2026-11-19T14:30:00.000Z" };
  await store.setSettings("a", settings, aCreated.updatedAt);
  await store.setState(
    "a",
    { state: "paused", pausedReason: "Failed 2 times.", updatedAt: "2026-11-19T15:00:00.000Z" },
    settings.updatedAt,
  );
}

async function readAnswers(store: RoutineStore) {
  const completed = { state: "completed", pausedReason: null, updatedAt: DONE_AT } as const;
  const paused = { state: "paused", pausedReason: "Too late", updatedAt: DONE_AT } as const;
  return {
    setState: [
      await store.setState("b", completed, B_MADE),
      await store.setState("b", paused, B_MADE),
      await store.setState("never-made", completed, B_MADE),
    ],
    sam: await store.list({ owner: SAM }),
    byConversation: (await store.list({ conversation: "conv-1" })).map(({ id }) => id),
    everyone: (await store.list()).map(({ id }) => id),
    one: await store.get("c"),
    missing: await store.get("never-made"),
    runs: await store.runs("a", { limit: 10 }),
    newestRun: await store.runs("a", { limit: 1 }),
    literalPercent: await store.runs("a", { limit: 10, query: "100%" }),
    literalUnderscore: await store.runs("a", { limit: 10, query: "check _" }),
    noWildcardMatch: await store.runs("a", { limit: 10, query: "check X" }),
    errorQuery: await store.runs("a", { limit: 10, query: "CUBE" }),
    bounded: await store.runs("a", {
      limit: 10,
      from: "2026-11-18T14:00:00.000Z",
      to: "2026-11-18T14:00:00.000Z",
    }),
  };
}

const EDIT_GRANT = {
  id: "grant-1",
  command: "web.read",
  target: "https://docs.example.test/notes/",
  label: "Read release notes",
  grantedAt: DONE_AT,
};

/** A task is edited and renamed as a prompt is, and only while it is as it was read. */
async function taskEdits(store: RoutineStore) {
  const saved = routine("plain", SAM, B_MADE, PLAIN);
  await store.create(saved);
  const input = { measures: ["orders.count"] };
  const task = { ...TASK, input };
  const renamed = { ...saved, task };
  const edited = { ...saved, task: { ...task, input: { ...input, limit: 1 } }, updatedAt: DONE_AT };
  const done = [
    await store.setText(saved.id, renamed, saved),
    await store.setText(saved.id, saved, saved),
    await store.setSettings(saved.id, edited, B_MADE),
  ];
  const latest = await store.get(saved.id);
  await store.remove(saved.id);
  return { done, task: latest?.task };
}

/** A routine's check: as it was made, changed by an edit, and with its metric renamed. */
async function checkEdits(store: RoutineStore, work: WorkStore) {
  const saved = alertRoutine("watching", SAM, B_MADE);
  const { check } = saved;
  await store.create(saved);
  await addCheckRun(work, saved.id, { ...FAILED_CHECK, outcome: "true", error: null, sent: true });
  await addCheckRun(work, saved.id, { ...FAILED_CHECK, at: DONE_AT });
  const note = { ...check, note: "Look at stock." };
  const renamed = { ...note, sql: "SELECT placed < 10 AS triggered FROM result" };
  const edited = { ...saved, check: note };
  const done = [
    await store.setSettings(saved.id, { ...edited, updatedAt: DONE_AT }, B_MADE),
    await store.setText(saved.id, { ...edited, check: renamed }, saved),
    await store.setText(saved.id, { ...edited, check: renamed }, edited),
  ];
  const latest = await store.get(saved.id);
  const runs = await store.runs(saved.id, { limit: 10 });
  const worked = await store.runs(saved.id, { limit: 10, workOnly: true });
  await store.remove(saved.id);
  return { done, note: latest?.check?.note, sql: latest?.check?.sql, runs, worked };
}

async function concurrentEdits(store: RoutineStore) {
  const saved = routine("edited", SAM, B_MADE);
  await store.create(saved);
  await store.setConversation(saved.id, "conv-linked");
  const settings = {
    name: "Updated routine",
    schedule: saved.schedule,
    runAt: saved.runAt,
    prompt: saved.prompt,
    skill: saved.skill,
    skillInputs: saved.skillInputs,
    delivery: saved.delivery,
    updatedAt: DONE_AT,
  };
  const configuration = [
    await store.setSettings(saved.id, settings, B_MADE),
    await store.setSettings(saved.id, { ...settings, name: "Stale routine" }, B_MADE),
  ];
  const permissions = [
    await store.setGrants(saved.id, [EDIT_GRANT], [], DONE_AT),
    await store.setGrants(saved.id, [], [], DONE_AT),
  ];
  const text = { prompt: "Watch orders.cost.", skillInputs: { range: "orders.cost" } };
  const words = [
    await store.setText(saved.id, text, saved),
    await store.setText(saved.id, { ...text, prompt: null }, saved),
  ];
  const latest = await store.get(saved.id);
  await store.remove(saved.id);
  return { configuration, permissions, words, latest };
}

const WAITING: RoutineMemo = {
  conversation: "conv-b",
  turn: { beforeCost: 3, timezone: "UTC", delivery: "always", updatedAt: B_MADE },
  waiting: true,
  questionId: null,
  costUsd: 1,
};

/** A run that waits, is woken by a turn in its conversation, and ends. */
async function resumeRun(store: RoutineStore, work: WorkStore) {
  const about = { id: "r_wait", task: ROUTINE_TASK, input: { routine: "b", at: DONE_AT } };
  const by = { person: SAM, askedBy: SAM, via: "clock", origin: originOf("b") } as const;
  const run = waiting(newRun({ ...about, ...by }, DONE_AT), { memo: WAITING });
  await work.add(run, []);
  const waits = await store.runs("b", { limit: 10 });
  const spent = (await store.get("b"))?.spendUsd;
  const inChats = [await store.waiting("conv-1"), await store.waiting("conv-b")];
  await wake(work, [run.id], DONE_AT);
  const woken = await work.read(run.id);
  return { waits, spent, inChats, due: woken?.due, memo: woken && memoOf(woken) };
}

const STANDING: SavedStanding = {
  run: "r_check:standing",
  before: { answer: null, asOf: null, toldAt: null, failing: null },
  after: {
    ...{ answer: "true", asOf: "2026-11-19", toldAt: DONE_AT },
    failing: { since: DONE_AT, count: 2 },
  },
};

/** Where a check stands is kept beside its routine, which reads the same, and goes with it. */
async function standings(store: RoutineStore) {
  const saved = alertRoutine("standing", SAM, B_MADE);
  await store.create(saved);
  const first = await store.standing(saved.id);
  await store.setStanding(saved.id, STANDING);
  await store.setStanding("never-made", STANDING);
  const kept = await store.standing(saved.id);
  const updatedAt = (await store.get(saved.id))?.updatedAt;
  await store.remove(saved.id);
  return { first, kept, updatedAt, left: await store.standing(saved.id) };
}

/** Creates, updates, runs, searches, and removes routines, returning the observed results. */
export async function playRoutines(table: RoutineTable, work: WorkStore): Promise<unknown> {
  const store = withRuns(table, work);
  await seedRoutines(store, work);
  await editRoutines(store);
  const answers = await readAnswers(store);
  await work.forget("2026-11-19T00:00:00.000Z");
  const kept = await store.runs("a", { limit: 10 });
  await work.clear(originOf("a"));
  await store.remove("a");
  await store.remove("never-made");
  return {
    ...answers,
    resumed: await resumeRun(store, work),
    keptAfterForget: kept.map(({ at }) => at),
    afterRemove: (await store.list()).map(({ id }) => id),
    runsAfterClear: await store.runs("a", { limit: 10 }),
    concurrentEdits: await concurrentEdits(store),
    taskEdits: await taskEdits(store),
    checkEdits: await checkEdits(store, work),
    standings: await standings(store),
  };
}

export const ROUTINE_ANSWERS = {
  standings: { first: undefined, kept: STANDING, updatedAt: B_MADE, left: undefined },
  resumed: {
    waits: [
      {
        ...{ at: DONE_AT, outcome: "waiting", summary: null, error: null },
        ...{ conversation: "conv-b", costUsd: 1 },
      },
    ],
    ...{ spent: 1, inChats: [false, true], due: DONE_AT, memo: WAITING },
  },
  setState: [true, false, false],
  sam: [
    {
      ...aCreated,
      name: "Renamed",
      state: "paused",
      pausedReason: "Failed 2 times.",
      updatedAt: "2026-11-19T15:00:00.000Z",
      lastRun: { at: "2026-11-19T14:00:00.000Z", outcome: "failed" },
      spendUsd: 0.75,
    },
    {
      ...routine("b", SAM, B_MADE, { conversation: "conv-b" }),
      state: "completed",
      updatedAt: DONE_AT,
      lastRun: null,
      spendUsd: 0,
    },
  ],
  byConversation: ["a"],
  everyone: ["a", "b", "c"],
  one: { ...routine("c", MAYA, "2026-11-18T12:00:02.000Z", PLAIN), lastRun: null, spendUsd: 0 },
  missing: undefined,
  runs: [run2, run1],
  newestRun: [run2],
  literalPercent: [run1],
  literalUnderscore: [run1],
  noWildcardMatch: [],
  errorQuery: [run2],
  bounded: [run1],
  keptAfterForget: ["2026-11-19T14:00:00.000Z"],
  afterRemove: ["b", "c"],
  runsAfterClear: [],
  taskEdits: {
    done: [true, false, true],
    task: { ...TASK, input: { measures: ["orders.count"], limit: 1 } },
  },
  checkEdits: {
    ...{ done: [true, false, true], note: "Look at stock.", worked: [] },
    sql: "SELECT placed < 10 AS triggered FROM result",
    runs: [
      {
        ...{ at: DONE_AT, outcome: "failed", error: "Cube failed (500)", summary: null },
        ...{ conversation: null, costUsd: null },
        check: { triggered: null, row: null, asOf: null, sent: false },
      },
      {
        ...{ at: "2026-11-19T14:00:00.000Z", outcome: "ran", error: null, summary: null },
        ...{ conversation: null, costUsd: null },
        check: { triggered: true, row: null, asOf: null, sent: true },
      },
    ],
  },
  concurrentEdits: {
    configuration: [true, false],
    permissions: [true, false],
    words: [true, false],
    latest: {
      ...routine("edited", SAM, B_MADE, {
        name: "Updated routine",
        conversation: "conv-linked",
        prompt: "Watch orders.cost.",
        skillInputs: { range: "orders.cost" },
        grants: [EDIT_GRANT],
        updatedAt: "2026-11-19T16:00:00.001Z",
      }),
      lastRun: null,
      spendUsd: 0,
    },
  },
};
