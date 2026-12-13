// Shared scenario for routine stores: memory answers in a unit test and Postgres in a stack
// test, holding both implementations to the same contract.
import type { RoutineStore, StoredRoutine } from "./store.ts";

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

async function seedRoutines(store: RoutineStore): Promise<void> {
  await store.create(routine("b", SAM, B_MADE));
  await store.create(
    routine("a", SAM, "2026-11-18T12:00:00.000Z", {
      kind: "one_off",
      schedule: null,
      runAt: "2026-11-19T14:00:00.000Z",
      prompt: null,
      skill: "weekly-review",
      skillInputs: { range: "7 days" },
      conversation: "conv-1",
    }),
  );
  await store.create(routine("c", MAYA, "2026-11-18T12:00:02.000Z"));
  await store.addRun("a", {
    at: "2026-11-18T14:00:00.000Z",
    outcome: "ran",
    summary: "100% check _ ok",
    error: null,
    conversation: "conv-1",
    costUsd: 0.25,
  });
  await store.addRun("a", {
    at: "2026-11-19T14:00:00.000Z",
    outcome: "failed",
    summary: null,
    error: "Cube failed (500)",
    conversation: "conv-1",
    costUsd: 0.5,
  });
  await store.addRun("gone", {
    at: "2026-11-19T14:00:00.000Z",
    outcome: "ran",
    summary: "Ignored",
    error: null,
    conversation: null,
    costUsd: 1,
  });
}

async function editRoutines(store: RoutineStore): Promise<void> {
  await store.setConversation("b", "conv-b");
  const [first] = await store.list({ owner: SAM });
  if (first !== undefined) {
    const { lastRun: _lastRun, spendUsd: _spend, ...stored } = first;
    await store.update({
      ...stored,
      name: "Renamed",
      state: "paused",
      pausedReason: "Failed 2 times.",
      updatedAt: "2026-11-19T15:00:00.000Z",
    });
  }
  await store.update(routine("never-made", SAM, "2026-11-19T15:00:00.000Z"));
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
  const latest = await store.get(saved.id);
  await store.remove(saved.id);
  return { configuration, permissions, latest };
}

const continuation = {
  beforeCost: 3,
  timezone: "UTC",
  delivery: "always",
  updatedAt: B_MADE,
} as const;

async function resumeRun(store: RoutineStore) {
  const request = "test-request";
  const run = {
    at: DONE_AT,
    conversation: "conv-b",
    summary: null,
    error: null,
    costUsd: 1,
    outcome: "waiting",
  } as const;
  await store.addRun("b", run, request, continuation);
  const waiting = await store.waiting("conv-b");
  const finished = await store.addRun(
    "b",
    { ...run, outcome: "ran", summary: "Orders", costUsd: 4 },
    request,
  );
  const repeated = await store.addRun("b", { ...run, outcome: "failed" }, request);
  return {
    waiting,
    finished,
    repeated,
    remaining: await store.waiting("conv-b"),
    rows: await store.runs("b", { limit: 10 }),
  };
}

/** Creates, updates, runs, searches, and removes routines, returning the observed results. */
export async function playRoutines(store: RoutineStore): Promise<unknown> {
  await seedRoutines(store);
  await editRoutines(store);
  const answers = await readAnswers(store);
  await store.forgetRuns("2026-11-19T00:00:00.000Z");
  const kept = await store.runs("a", { limit: 10 });
  await store.remove("a");
  await store.remove("never-made");
  return {
    ...answers,
    resumed: await resumeRun(store),
    keptAfterForget: kept.map(({ at }) => at),
    afterRemove: (await store.list()).map(({ id }) => id),
    runsAfterRemove: await store.runs("a", { limit: 10 }),
    concurrentEdits: await concurrentEdits(store),
  };
}

const aCreated = routine("a", SAM, "2026-11-18T12:00:00.000Z", {
  kind: "one_off",
  schedule: null,
  runAt: "2026-11-19T14:00:00.000Z",
  prompt: null,
  skill: "weekly-review",
  skillInputs: { range: "7 days" },
  conversation: "conv-1",
});

const run1 = {
  at: "2026-11-18T14:00:00.000Z",
  outcome: "ran",
  summary: "100% check _ ok",
  error: null,
  conversation: "conv-1",
  costUsd: 0.25,
};

const run2 = {
  at: "2026-11-19T14:00:00.000Z",
  outcome: "failed",
  summary: null,
  error: "Cube failed (500)",
  conversation: "conv-1",
  costUsd: 0.5,
};

export const ROUTINE_ANSWERS = {
  resumed: {
    waiting: [{ routineId: "b", requestId: "test-request", at: DONE_AT, continuation }],
    finished: true,
    repeated: false,
    remaining: [],
    rows: [
      {
        at: DONE_AT,
        conversation: "conv-b",
        summary: "Orders",
        error: null,
        costUsd: 4,
        outcome: "ran",
      },
    ],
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
  one: { ...routine("c", MAYA, "2026-11-18T12:00:02.000Z"), lastRun: null, spendUsd: 0 },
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
  runsAfterRemove: [],
  concurrentEdits: {
    configuration: [true, false],
    permissions: [true, false],
    latest: {
      ...routine("edited", SAM, B_MADE, {
        name: "Updated routine",
        conversation: "conv-linked",
        grants: [EDIT_GRANT],
        updatedAt: "2026-11-19T16:00:00.001Z",
      }),
      lastRun: null,
      spendUsd: 0,
    },
  },
};
