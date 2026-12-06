// One pass of the routine scheduler, over routines in memory and a fake RoutineRunner.
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { Person } from "../access/access.ts";
import type { CubeConnection } from "../cube/client.ts";
import { testContext } from "../test/context.ts";
import type { PreviousRoutineRun, RoutineRunner, StartedRoutineRun } from "./runner.ts";
import { runDueRoutines, type RoutineSchedulerParts } from "./scheduler.ts";
import type { Routine } from "./schema.ts";
import { memoryRoutines, type RoutineStore, type StoredRoutine } from "./store.ts";

let store: RoutineStore;
let now: Date;
let listed: Set<string>;
let reported: unknown[];
let startedIds: string[];
let seenPrevious: (PreviousRoutineRun | undefined)[];
let postedNotes: {
  readonly routineId: string;
  readonly reason: string;
  readonly requestId: string;
}[];
let startBehavior: (
  routine: Routine,
  requestId: string,
  previousRun: PreviousRoutineRun | undefined,
) => Promise<StartedRoutineRun>;

const SAM = "sam@acme.com";
const cube: CubeConnection = { apiUrl: "http://127.0.0.1:1", secret: "test" };

beforeEach(() => {
  store = memoryRoutines();
  now = new Date("2026-11-18T14:00:00.000Z"); // 9:00 AM EST
  listed = new Set([SAM]);
  reported = [];
  startedIds = [];
  seenPrevious = [];
  postedNotes = [];
  startBehavior = async (routine, requestId, previousRun) => {
    startedIds.push(requestId);
    seenPrevious.push(previousRun);
    const conversation = routine.conversation ?? "conv-new";
    return Promise.resolve({
      status: "started",
      conversation,
      settled: Promise.resolve({
        outcome: "ran",
        conversation,
        summary: "Summary",
        error: null,
        costUsd: 0.02,
      }),
    });
  };
});

function runner(): RoutineRunner {
  return {
    createConversation: async () => Promise.resolve("conv-created"),
    hasConversation: async () => Promise.resolve(true),
    start: async (routine, options) =>
      startBehavior(routine, options.requestId, options.previousRun),
    postNote: async (routine, note) => {
      postedNotes.push({ routineId: routine.id, reason: note.reason, requestId: note.requestId });
      return Promise.resolve();
    },
  };
}

function parts(overrides: Partial<RoutineSchedulerParts> = {}): RoutineSchedulerParts {
  return {
    store,
    runner: runner(),
    settings: async () => Promise.resolve({ timezone: "America/New_York" }),
    contextOf: async (owner) => {
      if (!listed.has(owner)) {
        return undefined;
      }
      const person: Person = {
        email: owner,
        role: "viewer",
        groups: ["everyone"],
        admin: false,
        support: false,
      };
      return Promise.resolve(
        testContext({ person, cube, repoDir: resolve("fixtures/client"), now: () => now }),
      );
    },
    now: () => now,
    report: (error) => reported.push(error),
    ...overrides,
  };
}

async function seed(overrides: Partial<StoredRoutine> = {}): Promise<StoredRoutine> {
  const made: StoredRoutine = {
    id: "r1",
    owner: SAM,
    name: "Follow-up",
    kind: "one_off",
    schedule: null,
    runAt: "2026-11-18T14:00:00.000Z",
    prompt: "Check conversion.",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation: "conv-1",
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt: "2026-11-18T13:00:00.000Z",
    updatedAt: "2026-11-18T13:00:00.000Z",
    ...overrides,
  };
  await store.create(made);
  return made;
}

describe("runDueRoutines", () => {
  it("starts the next due routine without waiting for the first turn and does not start it twice", async () => {
    await seed();
    await seed({ id: "r2" });
    const first = Promise.withResolvers<Awaited<StartedRoutineRun["settled"]>>();
    const usual = startBehavior;
    startBehavior = async (routine, requestId, previousRun) => {
      const started = await usual(routine, requestId, previousRun);
      return routine.id === "r1" ? { ...started, settled: first.promise } : started;
    };
    const inFlight = new Map<string, Promise<void>>();
    try {
      await expect(runDueRoutines(parts(), inFlight)).resolves.toBe(2);
      expect(startedIds).toHaveLength(2);
      expect((await store.get("r1"))?.state).toBe("active");
      await expect(runDueRoutines(parts(), inFlight)).resolves.toBe(0);
      expect(startedIds).toHaveLength(2);
    } finally {
      first.resolve({
        outcome: "ran",
        conversation: "conv-1",
        summary: null,
        error: null,
        costUsd: 0,
      });
    }
    await Promise.all(inFlight.values());
    expect((await store.get("r1"))?.state).toBe("completed");
  });

  it("skips future one-offs, runs due ones once, and completes them", async () => {
    await seed({ runAt: "2026-11-18T14:01:00.000Z" });
    await expect(runDueRoutines(parts())).resolves.toBe(0);

    now = new Date("2026-11-18T14:01:00.000Z");
    await expect(runDueRoutines(parts())).resolves.toBe(1);
    expect(startedIds).toEqual(["routine:r1:once:2026-11-18T14:01:00.000Z"]);
    const after = await store.get("r1");
    expect(after?.state).toBe("completed");
    expect(after?.spendUsd).toBe(0.02);

    await expect(runDueRoutines(parts())).resolves.toBe(0);
  });

  it("sets conversation immediately for new-conversation one-offs", async () => {
    await seed({ conversation: null });
    await expect(runDueRoutines(parts())).resolves.toBe(1);
    const after = await store.get("r1");
    expect(after?.conversation).toBe("conv-new");
    expect(after?.state).toBe("completed");
  });

  it("pauses expired or invalid one-offs without running them", async () => {
    await seed({ id: "expired", runAt: "2026-11-01T14:00:00.000Z" });
    await seed({ id: "invalid", runAt: null });
    await expect(runDueRoutines(parts())).resolves.toBe(0);
    expect((await store.get("expired"))?.pausedReason).toContain("7 days");
    expect((await store.get("invalid"))?.state).toBe("paused");
  });

  it("pauses a one-off on skip or failure so subsequent passes don't spam", async () => {
    await seed();
    startBehavior = async () =>
      Promise.resolve({
        status: "skipped",
        conversation: "conv-1",
        error: "Monthly AI ceiling reached.",
        settled: Promise.resolve({
          outcome: "skipped",
          conversation: "conv-1",
          summary: null,
          error: "Monthly AI ceiling reached.",
          costUsd: null,
        }),
      });
    await expect(runDueRoutines(parts())).resolves.toBe(1);
    const paused = await store.get("r1");
    expect(paused?.state).toBe("paused");
    expect(paused?.pausedReason).toBe("Monthly AI ceiling reached.");
    await expect(runDueRoutines(parts())).resolves.toBe(0);
  });

  it("pauses when the owner leaves access.yaml, and keeps concurrent owner edits", async () => {
    await seed({ id: "gone-owner" });
    listed.clear();
    await expect(runDueRoutines(parts())).resolves.toBe(0);
    expect((await store.get("gone-owner"))?.pausedReason).toContain("access.yaml");

    listed.add(SAM);
    const made = await seed({ id: "edited" });
    const base = parts();
    let edited = false;
    await expect(
      runDueRoutines({
        ...base,
        contextOf: async (owner) => {
          if (!edited) {
            edited = true;
            await store.update({ ...made, name: "Owner renamed", updatedAt: now.toISOString() });
          }
          return base.contextOf(owner);
        },
      }),
    ).resolves.toBe(1);
    const kept = await store.get("edited");
    expect(kept?.name).toBe("Owner renamed");
    expect(kept?.state).toBe("active");
  });

  it("runs recurring routines in the client timezone without repeating the same tick, and pauses on fatal failure", async () => {
    await seed({
      id: "rec",
      kind: "recurring",
      schedule: "0 9 * * *",
      runAt: null,
      createdAt: "2026-11-18T13:00:00.000Z",
      updatedAt: "2026-11-18T13:00:00.000Z",
    });
    await expect(runDueRoutines(parts())).resolves.toBe(1);
    expect(startedIds).toEqual(["routine:rec:2026-11-18T14:00:00.000Z"]);
    await expect(runDueRoutines(parts())).resolves.toBe(0);

    // Next day at 9:00 AM, fatal failure pauses it.
    now = new Date("2026-11-19T14:00:00.000Z");
    startBehavior = async (routine) =>
      Promise.resolve({
        status: "failed",
        conversation: routine.conversation,
        error: "Its conversation was deleted.",
        settled: Promise.resolve({
          outcome: "failed",
          conversation: routine.conversation,
          summary: null,
          error: "Its conversation was deleted.",
          costUsd: null,
          fatal: true,
        }),
      });
    await expect(runDueRoutines(parts())).resolves.toBe(1);
    expect((await store.get("rec"))?.state).toBe("paused");
  });

  it("forgets runs older than 365 days and isolates errors between routines", async () => {
    const made = await seed({
      id: "old",
      kind: "recurring",
      schedule: "0 9 * * *",
      runAt: null,
      state: "paused",
    });
    await store.addRun(made.id, {
      at: "2025-11-18T13:59:59.000Z",
      outcome: "ran",
      summary: "Old run",
      error: null,
      conversation: "conv-1",
      costUsd: 0.1,
    });
    await seed({ id: "throws" });
    await seed({ id: "ok" });
    startBehavior = async (routine, requestId) => {
      if (routine.id === "throws") {
        return Promise.reject(new Error("boom"));
      }
      startedIds.push(requestId);
      return {
        status: "started",
        conversation: routine.conversation,
        settled: Promise.resolve({
          outcome: "ran",
          conversation: routine.conversation,
          summary: "ok",
          error: null,
          costUsd: null,
        }),
      };
    };
    await expect(runDueRoutines(parts())).resolves.toBe(1);
    expect(reported).toHaveLength(1);
    expect(await store.runs(made.id, { limit: 10 })).toEqual([]);
    expect((await store.get("ok"))?.state).toBe("completed");
  });

  it("passes rolling previous summaries (including quiet runs) and keeps quiet routines active", async () => {
    await seed({
      id: "rolling",
      kind: "recurring",
      schedule: "0 9 * * *",
      runAt: null,
      delivery: "quiet_when_unchanged",
      createdAt: "2026-11-18T13:00:00.000Z",
      updatedAt: "2026-11-18T13:00:00.000Z",
    });
    startBehavior = async (routine, _req, previousRun) => {
      seenPrevious.push(previousRun);
      return Promise.resolve({
        status: "started",
        conversation: routine.conversation,
        settled: Promise.resolve({
          outcome: seenPrevious.length === 1 ? "quiet" : "ran",
          conversation: routine.conversation,
          summary: seenPrevious.length === 1 ? "All apps healthy." : "New bug found.",
          error: null,
          costUsd: 0.01,
        }),
      });
    };

    await expect(runDueRoutines(parts())).resolves.toBe(1);
    expect(seenPrevious[0]).toBeUndefined();
    expect((await store.get("rolling"))?.state).toBe("active");
    expect((await store.get("rolling"))?.lastRun?.outcome).toBe("quiet");

    // Failed run does not erase earlier quiet summary.
    now = new Date("2026-11-19T14:00:00.000Z");
    startBehavior = async (routine, _req, previousRun) => {
      seenPrevious.push(previousRun);
      return Promise.resolve({
        status: "started",
        conversation: routine.conversation,
        settled: Promise.resolve({
          outcome: "failed",
          conversation: routine.conversation,
          summary: null,
          error: "Transient timeout",
          costUsd: 0,
        }),
      });
    };
    await expect(runDueRoutines(parts())).resolves.toBe(1);
    expect(seenPrevious[1]).toMatchObject({ outcome: "quiet", summary: "All apps healthy." });
    expect((await store.get("rolling"))?.state).toBe("active");
  });

  it("pauses intraday/daily failures, waiting skips after 7 days with a note, and ignores ceiling skips", async () => {
    await seed({
      id: "intraday",
      kind: "recurring",
      schedule: "0 9,12,15 * * *",
      runAt: null,
      createdAt: "2026-11-18T13:00:00.000Z",
      updatedAt: "2026-11-18T13:00:00.000Z",
    });
    startBehavior = async (routine) =>
      Promise.resolve({
        status: "started",
        conversation: routine.conversation,
        settled: Promise.resolve({
          outcome: "failed",
          conversation: routine.conversation,
          summary: null,
          error: "Model error",
          costUsd: null,
        }),
      });
    for (const [hour, expectedState] of [
      ["14", "active"],
      ["17", "active"],
      ["20", "paused"],
    ] as const) {
      now = new Date(`2026-11-18T${hour}:00:00.000Z`);
      await expect(runDueRoutines(parts())).resolves.toBe(1);
      expect((await store.get("intraday"))?.state).toBe(expectedState);
    }
    expect(postedNotes).toHaveLength(1);
    expect(postedNotes[0]?.routineId).toBe("intraday");
    expect(postedNotes[0]?.reason).toContain("Failed 3 times in a row");

    // Waiting skip after 7 days pauses with postNote; ceiling skip does not.
    await seed({
      id: "waiting",
      kind: "recurring",
      schedule: "0 9 * * *",
      runAt: null,
      createdAt: "2026-11-10T13:00:00.000Z",
      updatedAt: "2026-11-10T13:00:00.000Z",
    });
    await store.addRun("waiting", {
      at: "2026-11-11T14:00:00.000Z",
      outcome: "skipped",
      summary: null,
      error: "Skipped while waiting on an open confirmation or question.",
      conversation: "conv-1",
      costUsd: null,
    });
    await seed({
      id: "ceiling",
      kind: "recurring",
      schedule: "0 9 * * *",
      runAt: null,
      createdAt: "2026-11-10T13:00:00.000Z",
      updatedAt: "2026-11-10T13:00:00.000Z",
    });
    await store.addRun("ceiling", {
      at: "2026-11-11T14:00:00.000Z",
      outcome: "skipped",
      summary: null,
      error: "Ceiling reached.",
      conversation: "conv-1",
      costUsd: null,
    });
    now = new Date("2026-11-18T14:00:00.000Z");
    startBehavior = async (routine) => {
      const error =
        routine.id === "waiting"
          ? "Skipped while waiting on an open confirmation or question."
          : "Ceiling reached.";
      return Promise.resolve({
        status: "skipped",
        conversation: routine.conversation,
        error,
        settled: Promise.resolve({
          outcome: "skipped",
          conversation: routine.conversation,
          summary: null,
          error,
          costUsd: null,
          skipKind: routine.id === "waiting" ? "busy" : "ceiling",
        }),
      });
    };
    await expect(runDueRoutines(parts())).resolves.toBe(2);
    expect((await store.get("waiting"))?.state).toBe("paused");
    expect(postedNotes.some((n) => n.routineId === "waiting")).toBe(true);
    expect((await store.get("ceiling"))?.state).toBe("active");
  });
});
