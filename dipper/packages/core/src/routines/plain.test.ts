// A routine that runs a task in place of a prompt: with no chat and no AI model, and its result in
// its owner's Inbox (concept/routines.md#a-routine-without-ai).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { UsageEvent } from "../usage/events.ts";
import { identityIn } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { analysisFixture, functionSandbox, returnedFixture } from "../functions/fixtures.ts";
import type { FunctionResult } from "../functions/schema.ts";
import { NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import type { RoutineRunOptions } from "./runner.ts";
import { RoutineView } from "./schema.ts";

const opaque: unknown = expect.any(String);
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
  const stores = {
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    notes: memoryNotes(),
  };
  const events: UsageEvent[] = [];
  let at = START;
  let result: FunctionResult = analysisFixture();
  let problem: string | null = null;
  const demoted = new Set<string>();
  const as = (email: string): Context => {
    const context = fake.as(email, repo);
    const { person } = context;
    return {
      ...{ ...context, person: demoted.has(email) ? { ...person, role: "viewer" } : person },
      ...{ ...stores, signsIn: true },
      usage: { ...stores.usage, record: (event) => events.push(event) },
      ...{ now: () => new Date(at), timezone: "America/New_York" },
      sandbox: functionSandbox(() => ({ ...returnedFixture(result), problem })),
    };
  };
  const run = async (name: string, input: object, person = "sam") =>
    runCommand(name, input, as(`${person}@acme.com`));
  return {
    ...{ run, stores, events, as, repo },
    /** Runs a command as sam from the web app they signed in to. */
    press: async (name: string, input: object) =>
      runCommand(name, input, {
        ...as("sam@acme.com"),
        surface: { name: "web", via: "session" },
      }),
    /** Runs a command as sam from Claude or ChatGPT, whose questions Dipper doesn't see. */
    fromOutside: async (name: string, input: object) =>
      runCommand(name, input, {
        ...as("sam@acme.com"),
        surface: { name: "mcp", profile: "developer", scope: "write" },
      }),
    demote: (person: string) => demoted.add(`${person}@acme.com`),
    create: async (input: object, person?: string) =>
      answer(RoutineView, await run("routine.create", input, person)),
    /** Moves the clock on, then makes the minute's look, in a process with no chat. */
    after: async (days: number) => {
      at += days * DAY;
      return dueRoutines(as("sam@acme.com"), undefined, async (who) =>
        Promise.resolve({ ...as(who), surface: { name: "schedule" } }),
      );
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
    const { after, create, read, runs, told, events } = await setup();
    const { id, conversation, state } = await create(WEEKLY);
    expect({ conversation, state }).toEqual({ conversation: null, state: "active" });
    expect(await after(1)).toBe(0);
    expect([await after(4.1), await after(0.1), await after(7)]).toEqual([1, 0, 1]);
    const calls = events
      .filter((event) => event.command === "function.run")
      .map((event) => event.activity);
    expect(calls).toMatchObject(
      [0, 1].map(() => ({
        executor: "worker",
        trigger: "schedule",
        initiator: null,
        workId: opaque,
      })),
    );
    expect(calls[0]?.rootId).not.toBe(calls[1]?.rootId);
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
    const { create, run, told, events } = await setup();
    const { id } = await create(WEEKLY);
    await run("routine.pause", { id });
    expect(await run("routine.run", { id })).toMatchObject({
      ok: true,
      result: { id, conversation: null, status: "finished" },
    });
    expect(await told(id)).toContain("Orders grew");
    const manual = events.find((event) => event.command === "routine.run")?.activity;
    expect(events.find((event) => event.command === "function.run")?.activity).toMatchObject({
      rootId: manual?.rootId,
      parentId: manual?.attemptId,
      executor: "worker",
      trigger: manual?.trigger,
    });
  });

  it("counts only the owner's press as human, never the next scheduled run", async () => {
    const { after, create, press, events } = await setup();
    const { id } = await create(WEEKLY);
    expect(await press("routine.run", { id })).toMatchObject({ ok: true });
    expect(await after(6)).toBe(1);
    const pressed = events.find((event) => event.command === "routine.run")?.activity;
    expect(pressed).toMatchObject({ trigger: "human", executor: "caller" });
    const [asked, scheduled] = events
      .filter((event) => event.command === "function.run")
      .map((event) => event.activity);
    expect(asked).toMatchObject({
      trigger: "human",
      initiator: "sam@acme.com",
      executor: "worker",
      parentId: pressed?.attemptId,
    });
    expect(scheduled).toMatchObject({ trigger: "schedule", initiator: null, executor: "worker" });
    expect(scheduled?.rootId).not.toBe(pressed?.rootId);
  });

  it("completes a one-off", async () => {
    const { after, create, read } = await setup();
    const { id } = await create({ name: "Once", runAt: "2026-11-19T09:00:00Z", task: TREND });
    expect([await after(1), await after(1)]).toEqual([1, 0]);
    expect((await read(id))?.state).toBe("completed");
  });
});

describe("a routine that takes an action", () => {
  const pinned = { ...WEEKLY, task: PIN };

  it("refuses to save a masked note from chat when the routine runs", async () => {
    const { after, as, runs } = await setup();
    const maya = as("maya@acme.com");
    expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
    const { person, principalId } = identityIn(await readAccessFile(maya.repoDir), "maya@acme.com");
    const editor = { ...maya, person, principalId };
    const title = "Stockist";
    const before = "A store that resells our tents. Contact jules@example.org.";
    const { id, revision } = answer(
      NoteView,
      await runCommand("note.create", { title, text: before }, editor),
    );
    const text = "A store that resells our tents. Contact [email].";
    const task = { name: "command:note.revise", input: { id, revision, title, text } };
    const created = await runCommand(
      "routine.create",
      { ...WEEKLY, task },
      { ...editor, surface: { name: "chat" } },
    );
    const routine = answer(RoutineView, created);
    await after(6);
    expect((await runs(routine.id))[0]).toMatchObject({
      outcome: "failed",
      error: saying("Placeholders could replace contact details"),
    });
    const now = answer(NoteView, await runCommand("note.get", { id }, editor));
    expect(now).toMatchObject({ revision, text: before });
  });

  it("does what it was set up to do each time, with nothing more to allow", async () => {
    const { after, create, runs, stores, told } = await setup();
    const { id, state } = await create(pinned);
    expect(state).toBe("active");
    expect(await after(6)).toBe(1);
    expect((await runs(id))[0]).toMatchObject({ outcome: "ran", summary: "Done: Pin app sales." });
    expect(await told(id)).toBe("Done: Pin app sales.");
    const [run] = await stores.work.newest([`routine:${id}`], 5);
    const [child] = await stores.work.children(run?.id ?? "");
    const lines = await stores.work.lines(child?.id ?? "");
    expect(lines.map(({ because }) => because)).toContain(
      "Its owner set it up to do this: Pin app sales.",
    );
  });

  it("does it once, for a one-off", async () => {
    const { after, create, read, told } = await setup();
    const { id } = await create({ name: "Once", runAt: "2026-11-19T09:00:00Z", task: PIN });
    expect([await after(1), await after(1)]).toEqual([1, 0]);
    expect(await told(id)).toBe("Done: Pin app sales.");
    expect((await read(id))?.state).toBe("completed");
  });

  it("does only what its owner still may, when it runs", async () => {
    const { after, create, demote, read, runs } = await setup();
    const load = { name: "command:load.start", input: { load: "shopify" } };
    const { id } = await create({ ...WEEKLY, task: load }, "omar");
    demote("omar");
    await after(6);
    expect((await runs(id))[0]).toMatchObject({ outcome: "failed", error: saying("developer") });
    expect((await read(id))?.state).toBe("paused");
  });

  it("is set up, changed and turned back on only where a person confirms it", async () => {
    const { create, fromOutside, run } = await setup();
    const no = refused("forbidden", "in Dipper's chat");
    expect(await fromOutside("routine.create", pinned)).toMatchObject(no);
    const { id } = await create(pinned);
    await run("routine.pause", { id });
    expect(await fromOutside("routine.update", { id, schedule: "0 * * * *" })).toMatchObject(no);
    expect(await fromOutside("routine.resume", { id })).toMatchObject(no);
    const reads = answer(RoutineView, await fromOutside("routine.create", WEEKLY));
    const act = { id: reads.id, task: PIN };
    expect(await fromOutside("routine.update", act)).toMatchObject(no);
    expect(await run("routine.update", act)).toMatchObject({ result: { task: PIN } });
  });

  it("holds no permissions beside its action, so there is none to take away", async () => {
    const { create, run } = await setup();
    const { id } = await create(pinned);
    const no = refused("invalid_input", "Pause or remove it");
    const grant = { id, command: "pin.add", input: PIN.input };
    expect(await run("routine.grant.add", grant)).toMatchObject(no);
    expect(await run("routine.grant.revoke", { id, grantId: "a" })).toMatchObject(no);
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

  it("refuses a conversation on a task-only routine, and allows chaining a task with a prompt", async () => {
    const { create, run } = await setup();
    const invalid = refused("invalid_input", "task");
    const once = { name: "Once", runAt: "2026-12-01T09:00:00Z", task: TREND };
    expect(await run("routine.create", { ...once, conversation: "current" })).toMatchObject(
      invalid,
    );
    const created = await create({ ...WEEKLY, prompt: "Summarize the trend" });
    expect(created).toMatchObject({ task: TREND, prompt: "Summarize the trend" });
    const { id } = await create(WEEKLY);
    expect(await run("routine.update", { id, prompt: "Look" })).toMatchObject({
      ok: true,
      result: { task: TREND, prompt: "Look" },
    });
    expect(await run("routine.update", { id, task: null })).toMatchObject({
      ok: true,
      result: { prompt: "Look" },
    });
  });

  it("chains a task into an AI turn, passing its output as data and stopping on task failure", async () => {
    const { as, create, returns, runs } = await setup();
    const seen: RoutineRunOptions[] = [];
    const runner = fakeRunner({
      start: async ({ delivery, updatedAt }, options) => {
        seen.push(options);
        return Promise.resolve({
          conversation: "chat",
          turn: { beforeCost: 0, timezone: "UTC", delivery, updatedAt },
        });
      },
    });
    const { id } = await create({ ...WEEKLY, prompt: "Explain what moved" });
    const at = new Date(START + 5.1 * DAY);
    await dueRoutines({ ...as("sam@acme.com"), now: () => at }, runner, async (who) =>
      Promise.resolve({ ...as(who), surface: { name: "schedule" } }),
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]?.taskResult).toMatchObject({
      name: "function:workspace.weekly",
      text: saying("Orders grew by about 3 per week."),
    });
    expect((await runs(id))[0]).toMatchObject({ outcome: "ran", summary: "Checked" });

    returns({}, "Missing column");
    const nextAt = new Date(START + 12.1 * DAY);
    await dueRoutines({ ...as("sam@acme.com"), now: () => nextAt }, runner, async (who) =>
      Promise.resolve({ ...as(who), surface: { name: "schedule" } }),
    );
    expect(seen).toHaveLength(1);
    expect((await runs(id))[0]).toMatchObject({
      outcome: "failed",
      error: saying("Missing column"),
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
      check: {
        query: { measures: ["orders.count"] },
        preset: { measure: "orders.count", comparison: "below", threshold: 50 },
      },
      schedule: { every: "day", hour: 9 },
    };
    expect(await run("routine.create", alert)).toMatchObject(full);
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
