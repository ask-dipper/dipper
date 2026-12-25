// When a routine runs, and what follows when it doesn't go well (concept/routines.md#schedule-and-guardrails).
import { describe, expect, it } from "bun:test";
import { addAlertRun, alert } from "../alerts/scenario.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import { memoryWork } from "../kernel/store.ts";
import type { RoutineRunner, RoutineRunOptions } from "./runner.ts";
import { playRoutines, ROUTINE_ANSWERS } from "./scenario.ts";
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
  expect(await playRoutines(memoryRoutines(), memoryWork())).toEqual(ROUTINE_ANSWERS);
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

it("holds a coworker's message until the chat is free, and keeps the order", async () => {
  let free = false;
  const { start } = fakeRunner();
  const { after, create, sam, started, outcomes } = await setup({
    start: async (...asked) =>
      free ? start(...asked) : { outcome: "skipped", conversation: "chat", reason: "busy" },
  });
  const id = await create({ name: "Triage", prompt: "Check", senders: ["@maya"] });
  const maya: Context = { ...sam, ...{ person: fake.as("maya@acme.com", sam.repoDir).person } };
  for (const text of ["first", "second"]) {
    await runCommand("inbox.send", { to: ["@sam"], text }, maya);
  }
  expect([await after(0.1), await after(0.1), await outcomes(id)]).toEqual([1, 0, []]);
  free = true;
  await after(0.1);
  await after(0.1);
  expect(started.map(({ trigger }) => trigger?.text).at(-1)).toBe("second");
  expect(await outcomes(id)).toEqual(["ran", "ran"]);
});

it("takes what its runs said with it when its owner removes it", async () => {
  const { after, create, sam, stores } = await setup();
  const id = await create(DAILY);
  await after(0.5);
  expect(await runCommand("routine.remove", { id }, sam)).toMatchObject({ ok: true });
  const left = await stores.work.from(`routine:${id}`);
  expect(left).toMatchObject([{ state: "done", result: null, input: null }]);
});

describe("a routine that an alert starts", () => {
  const SAM = "sam@acme.com";
  const at = (hours: number): string => new Date(START + hours * HOUR).toISOString();

  async function watching() {
    const kit = await setup();
    const { stores, create } = kit;
    await stores.alerts.create(alert("low", SAM, at(-1)));
    const found = async (hours: number, outcome: "true" | "false", sent: boolean) =>
      addAlertRun(stores.work, "low", {
        ...{ at: at(hours), outcome, sent },
        ...{ row: null, asOf: null, error: null },
      });
    const id = await create({ name: "Look into it", prompt: "Why did sales drop?", alert: "low" });
    return { ...kit, id, found };
  }

  it("runs once each time the alert has that to tell, and not while it stays true", async () => {
    const { after, found, id, outcomes, read } = await watching();
    expect(await read(id)).toMatchObject({ alert: "low", schedule: null });
    expect(await after(1)).toBe(0);
    await found(1.1, "false", false);
    expect(await after(0.5)).toBe(0);
    await found(2, "true", true);
    expect([await after(1), await after(0.1), await after(0.1)]).toEqual([1, 0, 0]);
    await found(3, "true", false);
    expect(await after(1)).toBe(0);
    await found(5, "true", true);
    expect(await after(2)).toBe(1);
    expect(await outcomes(id)).toEqual(["ran", "ran"]);
  });

  it("doesn't run for what the alert found before it was made", async () => {
    const { after, found } = await watching();
    await found(-0.5, "true", true);
    expect(await after(1)).toBe(0);
  });

  it("pauses when the alert is removed", async () => {
    const { after, id, read, stores } = await watching();
    await stores.alerts.remove("low");
    expect(await after(1)).toBe(0);
    expect(await read(id)).toMatchObject({
      state: "paused",
      pausedReason: "The alert that starts it was removed.",
    });
  });

  it("takes only its owner's own alert, and one way to start", async () => {
    const { sam, stores, id } = await watching();
    await stores.alerts.create(alert("theirs", "maya@acme.com", at(-1)));
    const refused = async (name: string, input: object) => {
      const reply = await runCommand(name, input, sam);
      return reply.ok ? "" : reply.error.message;
    };
    const made = { name: "Look", prompt: "Why?" };
    expect(await refused("routine.create", { ...made, alert: "theirs" })).toBe(
      "You have no alert theirs.",
    );
    expect(await refused("routine.create", { ...DAILY, alert: "low" })).toMatch(/only one of/u);
    expect(await refused("routine.update", { id, alert: "theirs" })).toMatch(/no alert theirs/u);
  });

  it("goes back to a schedule, and to the alert again", async () => {
    const { sam, id } = await watching();
    const change = async (input: object) =>
      answer(RoutineView, await runCommand("routine.update", { id, ...input }, sam));
    const timed = await change({ schedule: "0 9 * * *" });
    expect([timed.alert, timed.schedule]).toEqual([undefined, "0 9 * * *"]);
    const again = await change({ alert: "low" });
    expect([again.alert, again.schedule, again.scheduleInWords, again.nextRunAt]).toEqual([
      ...["low", null, "When an alert turns true", null],
    ]);
  });
});
