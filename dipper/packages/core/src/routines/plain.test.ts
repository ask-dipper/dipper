// A routine that runs a task in place of a prompt: with no chat and no AI model, and its result in
// its owner's Inbox (concept/routines.md#a-routine-without-ai).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { analysisFixture, functionSandbox, returnedFixture } from "../functions/fixtures.ts";
import type { FunctionResult } from "../functions/schema.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { RoutineView } from "./schema.ts";

const START = new Date("2026-11-18T13:30:00.000Z").getTime(); // 8:30 in New York, a Wednesday.
const DAY = 24 * 3_600_000;
const MONDAYS = "0 9 * * 1";
const TREND = { name: "function:workspace.weekly", input: { params: { weeks: 6 } } };
const WEEKLY = { name: "Weekly trend", schedule: MONDAYS, task: TREND };
const PIN = { name: "command:pin.add", input: { app: "sales" } };

const SOURCE = `"""Orders by week."""


def run(weeks: int):
    return {}
`;
const fake = salesCube();

async function setup() {
  const repo = await clientRepo(false);
  await mkdir(join(repo, "functions"), { recursive: true });
  await writeFile(join(repo, "functions/weekly.py"), SOURCE);
  const stores = memoryStores((error) => {
    throw error;
  });
  let at = START;
  let result: FunctionResult = analysisFixture();
  let problem: string | null = null;
  const as = (person: string): Context => ({
    ...{ ...fake.as(`${person}@acme.com`, repo), ...stores },
    ...{ now: () => new Date(at), timezone: "America/New_York" },
    sandbox: functionSandbox(() => ({ ...returnedFixture(result), problem })),
  });
  const run = async (name: string, input: object, person = "sam") =>
    runCommand(name, input, as(person));
  return {
    ...{ as, run, stores },
    create: async (input: object) => answer(RoutineView, await run("routine.create", input)),
    /** Moves the clock on, then makes the minute's look, in a process with no chat. */
    after: async (days: number) => {
      at += days * DAY;
      return dueRoutines(as("sam"), undefined, async () => Promise.resolve(as("sam")));
    },
    returns: (next: Partial<FunctionResult>, wrong: string | null = null) => {
      result = { ...result, ...next };
      problem = wrong;
    },
    read: async (id: string) => stores.routines.get(id),
    runs: async (id: string) => stores.routines.runs(id, { limit: 50 }),
    told: async (id: string) =>
      (await stores.inbox.get("sam@acme.com", `routine-${id}`))?.messages.at(-1)?.text,
  };
}

const saying = (words: string): unknown => expect.stringContaining(words);
const refused = (code: string, words: string) => ({
  ok: false,
  error: { code, message: saying(words) },
});

describe("a routine that runs a function", () => {
  it("runs every Monday with no chat and no AI cost, and reports to Inbox", async () => {
    const { after, create, read, runs, told } = await setup();
    const { id, conversation, state } = await create(WEEKLY);
    expect({ conversation, state }).toEqual({ conversation: null, state: "active" });
    expect(await after(1)).toBe(0);
    expect([await after(4.1), await after(0.1), await after(7)]).toEqual([1, 0, 1]);
    expect((await runs(id)).map(({ outcome, costUsd }) => [outcome, costUsd])).toEqual([
      ["ran", 0],
      ["ran", 0],
    ]);
    expect(await read(id)).toMatchObject({ spendUsd: 0, lastRun: { outcome: "ran" } });
    expect(await told(id)).toBe("Orders grew by about 3 per week.\n\nTrends\nChange per period: 3");
  });

  it("stays quiet while the result is the same, when asked to", async () => {
    const { after, create, returns, runs, told } = await setup();
    const { id } = await create({ ...WEEKLY, delivery: "quiet_when_unchanged" });
    await after(6);
    await after(7);
    returns({ summary: "Orders fell.", tables: {} });
    await after(7);
    expect((await runs(id)).map(({ outcome }) => outcome)).toEqual(["ran", "quiet", "ran"]);
    expect(await told(id)).toBe("Orders fell.");
  });

  it("tells its owner why it failed, and pauses after the second time", async () => {
    const { after, create, read, returns, told } = await setup();
    const { id } = await create(WEEKLY);
    returns({}, "The table is empty.");
    await after(6);
    expect(await told(id)).toBe("The table is empty.");
    expect((await read(id))?.state).toBe("active");
    await after(7);
    const reason = "Failed 2 times in a row. Last error: The table is empty.";
    expect(await read(id)).toMatchObject({ state: "paused", pausedReason: reason });
    expect(await told(id)).toBe(`The table is empty.\n\nDipper paused this routine. ${reason}`);
  });

  it("runs now when its owner asks, even while paused", async () => {
    const { create, run, told } = await setup();
    const { id } = await create(WEEKLY);
    await run("routine.pause", { id });
    expect(await run("routine.run", { id })).toMatchObject({
      ok: true,
      result: { id, conversation: null, status: "finished" },
    });
    expect(await told(id)).toContain("Orders grew");
  });

  it("completes a one-off", async () => {
    const { after, create, read } = await setup();
    const { id } = await create({ name: "Once", runAt: "2026-11-19T09:00:00Z", task: TREND });
    expect([await after(1), await after(1)]).toEqual([1, 0]);
    expect((await read(id))?.state).toBe("completed");
  });
});

describe("a routine that changes something", () => {
  const pinned = { ...WEEKLY, task: PIN };

  it("waits for its owner's permission, which covers that one thing", async () => {
    const { after, create, run, runs, told } = await setup();
    const { id, state, needs, pausedReason } = await create(pinned);
    expect({ state, needs, pausedReason }).toEqual({
      ...{ state: "paused", needs: "Pin app sales" },
      pausedReason: "It needs your permission first: Pin app sales.",
    });
    expect(await run("routine.resume", { id })).toMatchObject(
      refused("forbidden", "Pin app sales"),
    );
    expect(await run("routine.run", { id })).toMatchObject(refused("forbidden", "Pin app sales"));
    await run("routine.grant.add", { id, command: "pin.add", input: PIN.input });
    expect(await run("routine.resume", { id })).toMatchObject({ ok: true });
    expect(await after(6)).toBe(1);
    expect((await runs(id))[0]).toMatchObject({ outcome: "ran" });
    expect(await told(id)).toBe("pin.add ran.");
  });

  it("does nothing once its permission is gone", async () => {
    const { after, create, read, run, runs, stores } = await setup();
    const { id } = await create(pinned);
    await run("routine.grant.add", { id, command: "pin.add", input: PIN.input });
    await run("routine.resume", { id });
    const grantId = (await read(id))?.grants[0]?.id;
    await run("routine.grant.revoke", { id, grantId });
    await after(6);
    expect((await runs(id))[0]).toMatchObject({ outcome: "failed" });
    expect((await read(id))?.state).toBe("paused");
    expect(await stores.work.newest([`routine:${id}`], 5)).toHaveLength(1);
  });
});

describe("what a routine without a chat may run", () => {
  it.each([
    ["a command that isn't there", { name: "command:no.such" }, "not_found", "no.such"],
    ["a function that isn't there", { name: "function:workspace.no" }, "not_found", "workspace.no"],
    [
      "an input the command doesn't take",
      { ...PIN, input: { apps: 1 } },
      "invalid_input",
      "pin.add",
    ],
    [
      "a removal",
      { name: "command:pin.remove", input: { app: "sales" } },
      "forbidden",
      "pin.remove",
    ],
    [
      "another routine",
      { name: "command:routine.run", input: { id: "a" } },
      "forbidden",
      "routine.run",
    ],
    [
      "what only a chat has",
      { name: "command:answer.chart", input: {} },
      "forbidden",
      "answer.chart",
    ],
  ])("refuses %s", async (_what, task, code, words) => {
    const { run } = await setup();
    const input = { input: {}, ...task };
    expect(await run("routine.create", { ...WEEKLY, task: input }, "omar")).toMatchObject(
      refused(code, words),
    );
  });

  it("refuses a change that holds no permission: once, or for a message", async () => {
    const { run } = await setup();
    const { schedule: _schedule, ...plain } = { ...WEEKLY, task: PIN };
    for (const when of [{ runAt: "2026-12-01T09:00:00Z" }, { senders: ["li@acme.com"] }]) {
      expect(await run("routine.create", { ...plain, ...when })).toMatchObject(
        refused("forbidden", "pin.add"),
      );
    }
  });

  it("refuses a task beside a prompt, a chat for one, and turning one into the other", async () => {
    const { create, run } = await setup();
    const invalid = refused("invalid_input", "task");
    expect(await run("routine.create", { ...WEEKLY, prompt: "Look" })).toMatchObject(invalid);
    const once = { name: "Once", runAt: "2026-12-01T09:00:00Z", task: TREND };
    expect(await run("routine.create", { ...once, conversation: "current" })).toMatchObject(
      invalid,
    );
    const { id } = await create(WEEKLY);
    expect(await run("routine.update", { id, prompt: "Look" })).toMatchObject(invalid);
    expect(await run("routine.update", { id, name: "Trend" })).toMatchObject({
      result: { name: "Trend", task: TREND },
    });
  });

  it("counts with the alerts, not with the routines that use AI", async () => {
    const { create, run, stores } = await setup();
    const { id } = await create(WEEKLY);
    const saved = await stores.routines.get(id);
    if (saved === undefined) {
      throw new Error("There is no routine.");
    }
    for (let each = 1; each < 25; each++) {
      await stores.routines.create({ ...saved, id: String(each) });
    }
    const full = refused("invalid_input", "25");
    expect(await run("routine.create", WEEKLY)).toMatchObject(full);
    const alert = {
      query: { measures: ["orders.count"] },
      preset: { measure: "orders.count", comparison: "below", threshold: 50 },
      schedule: { every: "day", hour: 9 },
    };
    expect(await run("alert.create", alert)).toMatchObject(full);
    const ai = { name: "AI", schedule: MONDAYS, prompt: "Look" };
    expect(await run("routine.create", ai)).toMatchObject({ ok: true });
  });

  it("shows an admin that it is there, and not what it runs", async () => {
    const { create, run } = await setup();
    const { id } = await create(WEEKLY);
    const seen = answer(RoutineView, await run("routine.get", { id }, "nia"));
    expect(seen.name).toBe("Weekly trend");
    expect(seen.task).toBeUndefined();
  });
});
