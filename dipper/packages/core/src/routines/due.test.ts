// When a routine runs, and what follows when it doesn't go well (concept/routines.md#schedule-and-guardrails).
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import { memoryJobs } from "../jobs/store.ts";
import type { RoutineRunner, RoutineRunOptions } from "./runner.ts";
import { addCheckRun, alertRoutine, playRoutines, ROUTINE_ANSWERS } from "./scenario.ts";
import { RoutineView } from "./schema.ts";
import { memoryRoutines } from "./store.ts";

const START = new Date("2026-11-18T13:30:00.000Z").getTime(); // 8:30 in New York, a Wednesday.
const HOUR = 3_600_000;
const DAILY = { name: "Sales", prompt: "How were sales?", schedule: "0 9 * * *" };
const fake = salesCube();

async function setup(over: Partial<RoutineRunner> = {}) {
  const repo = await clientRepo(false);
  const stores = memoryStores((error) => {
    throw error;
  });
  let at = START;
  const sam: Context = {
    ...{ ...fake.as("sam@acme.com", repo), ...stores },
    ...{ now: () => new Date(at), timezone: "America/New_York" },
  };
  const started: RoutineRunOptions[] = [];
  const inner = fakeRunner(over);
  const runner: RoutineRunner = {
    ...inner,
    start: async (routine, options) => {
      started.push(options);
      return inner.start(routine, options);
    },
  };
  const create = async (input: object): Promise<string> =>
    answer(RoutineView, await runCommand("routine.create", input, sam)).id;
  return {
    ...{ sam, stores, started, runner, create },
    /** Moves the clock on, then makes the minute's look. */
    after: async (hours: number) => {
      at += hours * HOUR;
      return dueRoutines(sam, runner);
    },
    read: async (id: string) => stores.routines.get(id),
    outcomes: async (id: string) =>
      (await stores.routines.runs(id, { limit: 50 })).map(({ outcome }) => outcome),
  };
}

const failing: Partial<RoutineRunner> = {
  look: async () =>
    Promise.resolve({
      ...{ outcome: "failed", summary: null, error: "No model" },
      ...{ conversation: "chat", costUsd: 0 },
    }),
};
const busy: Partial<RoutineRunner> = {
  start: async () =>
    Promise.resolve({ outcome: "skipped", conversation: "chat", reason: "question" }),
};

it("keeps runs in memory as Postgres does", async () => {
  expect(await playRoutines(memoryRoutines(), memoryJobs())).toEqual(ROUTINE_ANSWERS);
});

describe("a routine with a schedule", () => {
  it("runs once at its time, and once after days away, with its last summary", async () => {
    const { after, create, started, outcomes } = await setup();
    const id = await create(DAILY);
    expect([await after(0.25), await after(0.25), await after(0.1)]).toEqual([0, 1, 0]);
    expect(await after(24 * 5)).toBe(1);
    expect(await after(0.1)).toBe(0);
    expect(started.map(({ requestId }) => requestId)).toEqual([
      `routine:${id}:2026-11-18T14:00:00.000Z`,
      `routine:${id}:2026-11-23T14:00:00.000Z`,
    ]);
    expect(started[1]?.previousRun).toMatchObject({ summary: "Checked" });
    expect(await outcomes(id)).toEqual(["ran", "ran"]);
  });

  it("skips a time while its chat waits, and pauses after 7 days of that", async () => {
    const { after, create, outcomes, read } = await setup(busy);
    const id = await create(DAILY);
    await after(0.5);
    expect(await outcomes(id)).toEqual(["skipped"]);
    for (let day = 1; day < 7; day++) {
      await after(24);
    }
    expect((await read(id))?.state).toBe("active");
    await after(24);
    expect(await read(id)).toMatchObject({
      state: "paused",
      pausedReason: "Paused after 7 days while waiting on an open confirmation or active run.",
    });
  });

  it.each([
    ["0 9 * * *", 24, 2],
    ["0 * * * *", 1, 3],
  ])("on %s, pauses and says so after failing", async (schedule, hours, times) => {
    const notes: string[] = [];
    const { after, create, read } = await setup({
      ...failing,
      postNote: async (_routine, { reason }) => {
        notes.push(reason);
        return Promise.resolve();
      },
    });
    const id = await create({ ...DAILY, schedule });
    await after(0.5);
    for (let run = 1; run < times; run++) {
      expect((await read(id))?.state).toBe("active");
      await after(hours);
    }
    const reason = `Failed ${String(times)} times in a row. Last error: No model`;
    expect(await read(id)).toMatchObject({ state: "paused", pausedReason: reason });
    expect(notes).toEqual([reason]);
  });

  it("starts nothing while its own turn goes on, and starts the missed time after it", async () => {
    let going = true;
    const { look } = fakeRunner();
    const { after, create, started } = await setup({
      look: async (...asked) => (going ? undefined : look(...asked)),
    });
    await create({ ...DAILY, schedule: "0 * * * *" });
    expect([await after(0.5), await after(1), await after(1)]).toEqual([1, 0, 0]);
    going = false;
    expect([await after(0.1), await after(0.1), await after(0.1)]).toEqual([0, 1, 0]);
    expect(started).toHaveLength(2);
  });

  it("is paused, not failed, once its owner has left", async () => {
    const { after, create, sam, stores, outcomes } = await setup();
    const id = await create(DAILY);
    const routine = await stores.routines.get(id);
    await stores.routines.remove(id);
    if (routine !== undefined) {
      await stores.routines.create({ ...routine, owner: "gone@acme.com" });
    }
    expect(sam.person.email).not.toBe("gone@acme.com");
    expect(await after(1)).toBe(0);
    expect(await outcomes(id)).toEqual([]);
    expect(await stores.routines.get(id)).toMatchObject({
      state: "paused",
      pausedReason: "Its owner is no longer listed in access.yaml.",
    });
  });
});

describe("a routine that runs once", () => {
  const once = { name: "Once", prompt: "Check", runAt: "2026-11-18T14:00:00.000Z" };

  it("is completed once it ran, and paused when it was due over a week ago", async () => {
    const { after, create, read } = await setup();
    const id = await create(once);
    expect(await after(1)).toBe(1);
    expect((await read(id))?.state).toBe("completed");
    const late = await create({ ...once, runAt: "2026-11-19T14:00:00.000Z" });
    expect(await after(24 * 9)).toBe(0);
    expect(await read(late)).toMatchObject({
      state: "paused",
      pausedReason: "Its scheduled time was more than 7 days ago.",
    });
  });

  it("waits when chat goes off as it starts, and says nothing of it", async () => {
    let off = true;
    const { start } = fakeRunner();
    const { after, create, outcomes, read } = await setup({
      start: async (...asked) =>
        off ? { outcome: "held", conversation: null, error: "Chat is off." } : start(...asked),
    });
    const id = await create(once);
    expect(await after(1)).toBe(1);
    expect([await outcomes(id), (await read(id))?.state]).toEqual([[], "active"]);
    off = false;
    expect(await after(0.1)).toBe(0);
    expect((await read(id))?.state).toBe("completed");
  });

  it("is paused when its run was stopped, and can't be started twice", async () => {
    const { after, create, read, sam, outcomes } = await setup({
      look: async () => Promise.resolve(undefined),
    });
    const id = await create(once);
    await after(1);
    const stopped = await runCommand(
      "run.cancel",
      { id: `r_routine:${id}:once:${once.runAt}` },
      sam,
    );
    expect(stopped).toMatchObject({ ok: false }); // Only a developer may.
    const dev: Context = { ...sam, person: { ...sam.person, role: "developer" } };
    const cancel = { run: `r_routine:${id}:once:${once.runAt}` };
    expect(await runCommand("run.cancel", cancel, dev)).toMatchObject({ ok: true });
    expect(await after(0.1)).toBe(0);
    expect(await outcomes(id)).toEqual(["skipped"]);
    expect(await read(id)).toMatchObject({
      state: "paused",
      pausedReason: "Its run didn't finish.",
    });
  });
});

it("takes what its runs said with it when its owner removes it", async () => {
  const { after, create, sam, stores } = await setup();
  const id = await create(DAILY);
  await after(0.5);
  expect(await runCommand("routine.remove", { id }, sam)).toMatchObject({ ok: true });
  const left = await stores.work.newest([`routine:${id}`], 5);
  expect(left).toMatchObject([{ status: "done", result: null, input: null }]);
});

describe("a routine with a check and a prompt", () => {
  const SAM = "sam@acme.com";
  const at = (hours: number): string => new Date(START + hours * HOUR).toISOString();

  async function watching() {
    const kit = await setup();
    const { stores } = kit;
    await stores.routines.create(alertRoutine("low", SAM, at(-1), { prompt: "Why?" }));
    const found = async (hours: number, outcome: "true" | "false", sent: boolean) =>
      addCheckRun(stores.work, "low", {
        ...{ at: at(hours), outcome, sent },
        ...{ row: null, asOf: null, error: null },
      });
    const worked = async () =>
      (await stores.routines.runs("low", { limit: 50, workOnly: true })).map(
        ({ outcome }) => outcome,
      );
    return { ...kit, found, worked };
  }

  it("runs once each time the check has that to tell, and not while it stays true", async () => {
    const { after, found, worked } = await watching();
    // Its schedule is when the check is looked at, not when it runs.
    expect(await after(1)).toBe(0);
    await found(1.1, "false", false);
    expect(await after(0.5)).toBe(0);
    await found(2, "true", true);
    expect([await after(1), await after(0.1), await after(0.1)]).toEqual([1, 0, 0]);
    await found(3, "true", false);
    expect(await after(1)).toBe(0);
    await found(5, "true", true);
    expect(await after(2)).toBe(1);
    expect(await worked()).toEqual(["ran", "ran"]);
  });

  it("doesn't run for what the check found before it was last changed", async () => {
    const { after, found, stores } = await watching();
    const saved = await stores.routines.get("low");
    if (saved === undefined) {
      throw new Error("There is no routine.");
    }
    await found(0.5, "true", true);
    await stores.routines.setSettings("low", { ...saved, updatedAt: at(0.9) }, at(-1));
    expect(await after(1)).toBe(0);
  });

  it("starts nothing itself when it is only a check", async () => {
    const { after, stores } = await setup();
    await stores.routines.create(alertRoutine("only", SAM, at(-1)));
    await addCheckRun(stores.work, "only", {
      ...{ at: at(0.5), outcome: "true", sent: true, row: null, asOf: null, error: null },
    });
    expect(await after(1)).toBe(0);
  });
});

it("starts the work of a check that turned true while chat was off, once chat is back", async () => {
  let off: string | undefined;
  const { stores, started, after } = await setup({ off: async () => Promise.resolve(off) });
  const alert = alertRoutine("late", "sam@acme.com", new Date(START).toISOString(), {
    prompt: "Why are orders low?",
    schedule: "0 * * * *",
  });
  await stores.routines.create(alert);
  const check = async (hour: number) => {
    const at = new Date(START + hour * HOUR).toISOString();
    const row = { orders_count: 3 };
    const found = { at, outcome: "true", row, asOf: null, error: null } as const;
    await addCheckRun(stores.work, "late", { ...found, sent: hour === 1 });
  };
  off = "Chat is off.";
  // True and told of at hour 1. It stays true each hour after, which is nothing new to tell.
  for (let hour = 1; hour <= 30; hour += 1) {
    await check(hour);
    await after(1);
  }
  expect(started).toHaveLength(0);
  off = undefined;
  await after(0.1);
  expect(started).toHaveLength(1);
});

it("completes a one-off that ran, though its owner renamed it while it was going", async () => {
  let going = true;
  const done = { outcome: "ran", summary: "Checked", error: null } as const;
  const { sam, create, after, read, outcomes } = await setup({
    look: async () =>
      Promise.resolve(going ? undefined : { ...done, conversation: "chat", costUsd: 0.02 }),
  });
  const runAt = "2026-11-18T14:00:00.000Z";
  const id = await create({ name: "Follow up", prompt: "How were sales?", runAt });
  await after(0.6);
  const renamed = await runCommand("routine.update", { id, name: "Sales follow-up" }, sam);
  expect(renamed).toMatchObject({ ok: true });
  going = false;
  await after(0.1);
  await after(0.1);
  expect(await outcomes(id)).toEqual(["ran"]);
  expect(await read(id)).toMatchObject({ state: "completed", pausedReason: null });
});

it("completes a one-off renamed while it waited over a week for its owner's answer", async () => {
  let answered = false;
  const turn = { conversation: "chat", costUsd: 0.02, error: null } as const;
  const { sam, create, after, read, outcomes } = await setup({
    look: async () =>
      Promise.resolve(
        answered
          ? { ...turn, outcome: "ran", summary: "Checked" }
          : { ...turn, outcome: "waiting", summary: null, questionId: "q" },
      ),
  });
  const runAt = "2026-11-18T14:00:00.000Z";
  const id = await create({ name: "Follow up", prompt: "How were sales?", runAt });
  await after(0.6);
  expect(await outcomes(id)).toEqual(["waiting"]);
  const renamed = await runCommand("routine.update", { id, name: "Sales follow-up" }, sam);
  expect(renamed).toMatchObject({ ok: true });
  await after(24 * 8);
  answered = true;
  await after(0.1);
  await after(0.1);
  expect(await outcomes(id)).toEqual(["ran"]);
  expect(await read(id)).toMatchObject({ state: "completed", pausedReason: null });
});

it("runs a one-off again when its owner moved it to a later time while it was going", async () => {
  let going = true;
  const { look } = fakeRunner();
  const { sam, create, after, read, started } = await setup({
    look: async (...asked) => (going ? undefined : look(...asked)),
  });
  const once = { name: "Follow up", prompt: "How were sales?" };
  const id = await create({ ...once, runAt: "2026-11-18T14:00:00.000Z" });
  await after(0.6);
  const moved = await runCommand("routine.update", { id, runAt: "2026-11-19T14:00:00.000Z" }, sam);
  expect(moved).toMatchObject({ ok: true });
  going = false;
  await after(0.1);
  expect((await read(id))?.state).toBe("active");
  await after(24);
  expect(started).toHaveLength(2);
  expect((await read(id))?.state).toBe("completed");
});

describe("a one-off its owner runs before its time", () => {
  const set = { name: "Follow up", prompt: "How were sales?", runAt: "2026-11-19T14:00:00.000Z" };

  /** Runs it a day early, edits it while that goes, and gives how often it ran after its time. */
  async function early(change: object) {
    let going = true;
    const { look } = fakeRunner();
    const kit = await setup({ look: async (...asked) => (going ? undefined : look(...asked)) });
    const id = await kit.create(set);
    const sam = { ...kit.sam, routineRunner: kit.runner };
    expect(await runCommand("routine.run", { id }, sam)).toMatchObject({ ok: true });
    expect(await runCommand("routine.update", { id, ...change }, sam)).toMatchObject({ ok: true });
    going = false;
    await kit.after(0.1);
    const state = (await kit.read(id))?.state;
    await kit.after(24 * 3);
    return { state, ran: kit.started.length, end: (await kit.read(id))?.state };
  }

  it("doesn't run again at that time, though they renamed it meanwhile", async () => {
    expect(await early({ name: "Sales" })).toEqual({
      ...{ state: "completed", ran: 1, end: "completed" },
    });
  });

  it("still runs at the later time they moved it to meanwhile", async () => {
    expect(await early({ runAt: "2026-11-20T14:00:00.000Z" })).toEqual({
      ...{ state: "active", ran: 2, end: "completed" },
    });
  });
});

it("leaves a one-off paused when its owner paused it while it was going", async () => {
  let going = true;
  const { look } = fakeRunner();
  const { sam, create, after, read } = await setup({
    look: async (...asked) => (going ? undefined : look(...asked)),
  });
  const runAt = "2026-11-18T14:00:00.000Z";
  const id = await create({ name: "Follow up", prompt: "How were sales?", runAt });
  await after(0.6);
  expect(await runCommand("routine.pause", { id }, sam)).toMatchObject({ ok: true });
  going = false;
  await after(0.1);
  expect(await read(id)).toMatchObject({ state: "paused", pausedReason: null });
});

it("doesn't start the work of a check that turned true over a week ago", async () => {
  let off: string | undefined = "Chat is off.";
  const { stores, started, after } = await setup({ off: async () => Promise.resolve(off) });
  const made = new Date(START).toISOString();
  await stores.routines.create(alertRoutine("old", "sam@acme.com", made, { prompt: "Why?" }));
  const at = new Date(START + HOUR).toISOString();
  const found = { at, outcome: "true", row: null, asOf: null, error: null, sent: true } as const;
  await addCheckRun(stores.work, "old", found);
  await after(24 * 7 + 2);
  off = undefined;
  await after(0.1);
  expect(started).toHaveLength(0);
});
