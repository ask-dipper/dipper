// The routine commands, over routines in memory and a fake RoutineRunner.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { Person } from "../access/access.ts";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { runCommand } from "../registry.ts";
import type { PreviousRoutineRun, RoutineRunner, RoutineTurnResult } from "../routines/runner.ts";
import { MAX_ACTIVE_ROUTINES, RoutineView } from "../routines/schema.ts";
import { memoryRoutines, type RoutineStore } from "../routines/store.ts";
import { testContext } from "../test/context.ts";
import { ceilingMessage } from "../usage/caps.ts";

let routines: RoutineStore;
let now: Date;
let conversations: Map<string, Set<string>>;
let createdCounter: number;
let nextStart: RoutineRunner["start"] | undefined;

const cube: CubeConnection = { apiUrl: "http://127.0.0.1:1", secret: "test" };

const person = (email: string, admin = false, groups = ["everyone"]): Person => ({
  email,
  role: "viewer",
  groups,
  admin,
  support: false,
});

const SAM = person("Sam@acme.com");
const LI = person("li@acme.com");
const MAYA = person("maya@acme.com", true);

function fakeRunner(): RoutineRunner {
  return {
    createConversation: async (owner) => {
      createdCounter += 1;
      const id = `conv-${String(createdCounter)}`;
      const owned = conversations.get(owner) ?? new Set<string>();
      owned.add(id);
      conversations.set(owner, owned);
      return Promise.resolve(id);
    },
    hasConversation: async (owner, conversationId) =>
      Promise.resolve(conversations.get(owner)?.has(conversationId) ?? false),
    start: async (routine, options) => {
      if (nextStart !== undefined) {
        return nextStart(routine, options);
      }
      const id = routine.conversation ?? `conv-${String(++createdCounter)}`;
      const result: RoutineTurnResult = {
        outcome: "ran",
        conversation: id,
        summary: "Checked weekly orders.",
        error: null,
        costUsd: 0.05,
      };
      const settled = (async () => {
        await options.onSettled?.(result);
        return result;
      })();
      return { conversation: id, settled };
    },
  };
}

function as(
  who: Person,
  {
    repoDir = resolve("fixtures/client"),
    origin,
  }: { repoDir?: string; origin?: { readonly conversation: string } } = {},
): Context {
  return testContext({
    person: who,
    cube,
    repoDir,
    routines,
    now: () => now,
    routineRunner: fakeRunner(),
    ...(origin === undefined ? {} : { origin }),
  });
}

async function done(name: string, input: unknown, context: Context): Promise<unknown> {
  const envelope = await runCommand(name, input, context);
  if (!envelope.ok) {
    throw new Error(`${name} failed (${envelope.error.code}): ${envelope.error.message}`);
  }
  return envelope.result;
}

const FUTURE = "2026-11-19T09:00:00-05:00";

beforeEach(() => {
  routines = memoryRoutines();
  now = new Date("2026-11-18T14:00:00.000Z");
  conversations = new Map([["sam@acme.com", new Set(["conv-existing"])]]);
  createdCounter = 0;
  nextStart = undefined;
});

describe("routine.create", () => {
  it("creates a recurring routine with its own dedicated conversation", async () => {
    const view = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        {
          name: " Weekly sales briefing ",
          schedule: "0 9 * * 1-5",
          prompt: " Summarize weekly orders. ",
        },
        as(SAM),
      ),
    );
    expect(view).toMatchObject({
      owner: "sam@acme.com",
      name: "Weekly sales briefing",
      kind: "recurring",
      schedule: "0 9 * * 1-5",
      runAt: null,
      prompt: "Summarize weekly orders.",
      skill: null,
      skillInputs: {},
      delivery: "always",
      conversation: "conv-1",
      state: "active",
      pausedReason: null,
      scheduleInWords: "Weekdays at 9:00 AM",
      nextRunAt: "2026-11-19T14:00:00.000Z",
    });
    expect(
      await runCommand(
        "routine.create",
        { name: "Bad", schedule: "0 9 * * *", prompt: "Hi", conversation: "conv-existing" },
        as(SAM),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("creates one-off routines targeting current, explicit, or new conversations", async () => {
    const fromCurrent = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        {
          name: "Follow up here",
          runAt: FUTURE,
          prompt: "Check conversion",
          conversation: "current",
        },
        as(SAM, { origin: { conversation: "conv-existing" } }),
      ),
    );
    expect(fromCurrent.kind).toBe("one_off");
    expect(fromCurrent.conversation).toBe("conv-existing");
    expect(fromCurrent.scheduleInWords).toBe("Once on Nov 19, 2026, 9:00 AM");
    expect(fromCurrent.nextRunAt).toBe("2026-11-19T14:00:00.000Z");

    const deferredNew = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        { name: "Deferred", runAt: FUTURE, prompt: "Check later" },
        as(SAM),
      ),
    );
    expect(deferredNew.conversation).toBeNull();

    expect(
      await runCommand(
        "routine.create",
        { name: "No origin", runAt: FUTURE, prompt: "Hi", conversation: "current" },
        as(SAM),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    expect(
      await runCommand(
        "routine.create",
        { name: "Missing", runAt: FUTURE, prompt: "Hi", conversation: "missing-conv" },
        as(SAM),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("validates schedule vs runAt, past runAt, quiet delivery on one-offs, and content", async () => {
    for (const bad of [
      { name: "Missing timing", prompt: "Hi" },
      { name: "Both timings", schedule: "0 9 * * *", runAt: FUTURE, prompt: "Hi" },
      { name: "Past", runAt: "2026-11-18T14:00:00.000Z", prompt: "Hi" },
      { name: "Bad instant", runAt: "2026-11-19T09:00:00", prompt: "Hi" },
      { name: "Quiet one-off", runAt: FUTURE, prompt: "Hi", delivery: "quiet_when_unchanged" },
      { name: "Empty content", schedule: "0 9 * * *" },
      {
        name: "Inputs without skill",
        schedule: "0 9 * * *",
        prompt: "Hi",
        skillInputs: { a: "1" },
      },
    ]) {
      expect(await runCommand("routine.create", bad, as(SAM))).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });

  it("validates bound skills, group access, and required/unknown skillInputs", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-routine-skills-"));
    await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: America/New_York\n");
    await mkdir(join(repoDir, "skills", "weekly-review"), { recursive: true });
    await writeFile(
      join(repoDir, "skills", "weekly-review", "SKILL.md"),
      `---
name: weekly-review
description: Weekly review.
inputs:
  - name: channel
    prompt: Which channel?
    required: true
  - name: notes
    prompt: Extra focus?
    required: false
---
Check revenue by channel.`,
    );
    await mkdir(join(repoDir, "skills", "finance-only"), { recursive: true });
    await writeFile(
      join(repoDir, "skills", "finance-only", "SKILL.md"),
      `---
name: finance-only
description: Finance only.
access:
  groups: [finance]
---
Run finance check.`,
    );

    expect(
      await runCommand(
        "routine.create",
        { name: "Missing skill", schedule: "0 9 * * *", skill: "no-such-skill" },
        as(SAM, { repoDir }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });

    expect(
      await runCommand(
        "routine.create",
        { name: "Restricted skill", schedule: "0 9 * * *", skill: "finance-only" },
        as(SAM, { repoDir }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });

    expect(
      await runCommand(
        "routine.create",
        { name: "Missing required input", schedule: "0 9 * * *", skill: "weekly-review" },
        as(SAM, { repoDir }),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    expect(
      await runCommand(
        "routine.create",
        {
          name: "Unknown input",
          schedule: "0 9 * * *",
          skill: "weekly-review",
          skillInputs: { channel: "web", bogus: "x" },
        },
        as(SAM, { repoDir }),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const created = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        {
          name: "Skill routine",
          schedule: "0 9 * * *",
          skill: "weekly-review",
          skillInputs: { channel: " web ", notes: "  " },
        },
        as(SAM, { repoDir }),
      ),
    );
    expect(created.skill).toBe("weekly-review");
    expect(created.skillInputs).toEqual({ channel: "web" });

    const removeSkill = { id: created.id, skill: null };
    const context = as(SAM, { repoDir });
    const before = await routines.get(created.id);
    expect(await runCommand("routine.update", removeSkill, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: "Give a prompt, a skill, or both." },
    });
    expect(await routines.get(created.id)).toEqual(before);
    const prompt = "Check orders.";
    const edited = Value.Parse(
      RoutineView,
      await done("routine.update", { ...removeSkill, prompt }, context),
    );
    expect(edited.prompt).toBe(prompt);
    expect(edited.skill).toBeNull();
    expect(edited.skillInputs).toEqual({});
  });

  it("caps active routines at 10 per person while ignoring completed one-offs", async () => {
    const completed = Value.Parse(
      RoutineView,
      await done("routine.create", { name: "Done one-off", runAt: FUTURE, prompt: "Hi" }, as(SAM)),
    );
    await routines.setState(
      completed.id,
      { state: "completed", pausedReason: null, updatedAt: now.toISOString() },
      completed.updatedAt,
    );
    for (let i = 0; i < MAX_ACTIVE_ROUTINES; i += 1) {
      await done("routine.create", { name: `R${String(i)}`, runAt: FUTURE, prompt: "Hi" }, as(SAM));
    }
    expect(
      await runCommand(
        "routine.create",
        { name: "Over limit", runAt: FUTURE, prompt: "Hi" },
        as(SAM),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

describe("routine.update, pause, resume, list, get, remove", () => {
  it("only lets recurring routines go quiet and keeps their delivery when rescheduled", async () => {
    const context = as(SAM);
    const input = { name: "Check sales", prompt: "Check sales" };
    const once = Value.Parse(
      RoutineView,
      await done("routine.create", { ...input, runAt: FUTURE }, context),
    );
    const delivery = "quiet_when_unchanged";
    expect(await runCommand("routine.update", { id: once.id, delivery }, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await routines.get(once.id)).toMatchObject({ delivery: "always", runAt: once.runAt });

    const weekly = Value.Parse(
      RoutineView,
      await done("routine.create", { ...input, schedule: "0 9 * * 1", delivery }, context),
    );
    const schedule = "0 10 * * 1";
    expect(await done("routine.update", { id: weekly.id, schedule }, context)).toMatchObject({
      kind: "recurring",
      schedule,
      runAt: null,
      delivery,
    });
  });

  it("refuses an edit prepared before the scheduler paused the routine", async () => {
    const created = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        { name: "Routine", schedule: "0 9 * * *", prompt: "Check orders." },
        as(SAM),
      ),
    );
    const concurrent: RoutineStore = {
      ...routines,
      setSettings: async (id, settings, prev) => {
        await routines.setState(
          id,
          { state: "paused", pausedReason: "Run failed", updatedAt: settings.updatedAt },
          prev,
        );
        return routines.setSettings(id, settings, prev);
      },
    };
    expect(
      await runCommand(
        "routine.update",
        { id: created.id, name: "New name" },
        {
          ...as(SAM),
          routines: concurrent,
        },
      ),
    ).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await routines.get(created.id)).toMatchObject({
      name: "Routine",
      state: "paused",
      pausedReason: "Run failed",
    });
  });

  it("updates fields within kind, pauses, resumes, and isolates access with admin redaction", async () => {
    const created = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        {
          name: "One-off check",
          runAt: FUTURE,
          prompt: "Original prompt",
          conversation: "conv-existing",
        },
        as(SAM),
      ),
    );

    const updated = Value.Parse(
      RoutineView,
      await done(
        "routine.update",
        { id: created.id, name: "Updated check", runAt: "2026-11-20T10:00:00-05:00" },
        as(SAM),
      ),
    );
    expect(updated.name).toBe("Updated check");
    expect(updated.runAt).toBe("2026-11-20T15:00:00.000Z");

    expect(
      await runCommand("routine.update", { id: created.id, schedule: "0 9 * * *" }, as(SAM)),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    // Non-owner non-admin sees nothing.
    expect(await runCommand("routine.get", { id: created.id }, as(LI))).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await done("routine.list", {}, as(LI))).toEqual([]);
    expect(await runCommand("routine.list", { everyone: true }, as(LI))).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });

    // Admin can list/get/pause/remove anyone's routine, without seeing private fields.
    const adminList = Value.Parse(
      Type.Array(RoutineView),
      await done("routine.list", { everyone: true }, as(MAYA)),
    );
    expect(adminList[0]?.prompt).toBeUndefined();
    expect(adminList[0]?.conversation).toBeUndefined();
    expect(adminList[0]?.skillInputs).toBeUndefined();
    expect(adminList[0]?.grants).toBeUndefined();

    const adminGet = Value.Parse(
      RoutineView,
      await done("routine.get", { id: created.id }, as(MAYA)),
    );
    expect(adminGet.prompt).toBeUndefined();

    const adminPaused = Value.Parse(
      RoutineView,
      await done("routine.pause", { id: created.id }, as(MAYA)),
    );
    expect(adminPaused.state).toBe("paused");
    expect(adminPaused.prompt).toBeUndefined();

    // Admin cannot update, resume, run, or read runs of another person's routine.
    for (const [cmd, input] of [
      ["routine.update", { id: created.id, name: "Hijack" }],
      ["routine.resume", { id: created.id }],
      ["routine.run", { id: created.id }],
      ["routine.runs", { id: created.id }],
    ] as const) {
      expect(await runCommand(cmd, input, as(MAYA))).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }

    // Owner filters by conversation and resumes.
    const byConversation = Value.Parse(
      Type.Array(RoutineView),
      await done("routine.list", { conversation: "conv-existing" }, as(SAM)),
    );
    expect(byConversation.map(({ id }) => id)).toEqual([created.id]);
    expect(
      await runCommand("routine.list", { everyone: true, conversation: "conv-existing" }, as(MAYA)),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const resumed = Value.Parse(
      RoutineView,
      await done("routine.resume", { id: created.id }, as(SAM)),
    );
    expect(resumed.state).toBe("active");

    // Resume refuses one-off whose runAt is now in the past.
    await done("routine.pause", { id: created.id }, as(SAM));
    now = new Date("2026-11-21T00:00:00.000Z");
    expect(await runCommand("routine.resume", { id: created.id }, as(SAM))).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });

    expect(await done("routine.remove", { id: created.id }, as(MAYA))).toEqual({
      id: created.id,
    });
  });

  it("refuses update, pause, resume, and run on completed one-offs", async () => {
    const created = Value.Parse(
      RoutineView,
      await done("routine.create", { name: "One-off", runAt: FUTURE, prompt: "Check" }, as(SAM)),
    );
    await routines.setState(
      created.id,
      { state: "completed", pausedReason: null, updatedAt: now.toISOString() },
      created.updatedAt,
    );
    for (const [cmd, input] of [
      ["routine.update", { id: created.id, name: "Rename" }],
      ["routine.pause", { id: created.id }],
      ["routine.resume", { id: created.id }],
      ["routine.run", { id: created.id }],
    ] as const) {
      expect(await runCommand(cmd, input, as(SAM))).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });
});

describe("routine.run and routine.runs", () => {
  it("runs a routine on demand, records outcome, and searches runs", async () => {
    const created = Value.Parse(
      RoutineView,
      await done("routine.create", { name: "Deferred", runAt: FUTURE, prompt: "Check" }, as(SAM)),
    );
    const started = await done("routine.run", { id: created.id }, as(SAM));
    expect(started).toEqual({ id: created.id, conversation: "conv-1", status: "started" });
    await eventually(async () => {
      expect((await routines.get(created.id))?.state).toBe("completed");
    });
    const runs = await done("routine.runs", { id: created.id, query: "WEEKLY" }, as(SAM));
    expect(runs).toMatchObject([{ outcome: "ran", conversation: "conv-1", costUsd: 0.05 }]);

    expect(
      await runCommand(
        "routine.runs",
        { id: created.id, from: "2026-11-20T00:00:00Z", to: "2026-11-19T00:00:00Z" },
        as(SAM),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("maps skipped and fatal failures on routine.run while recording the run", async () => {
    const created = Value.Parse(
      RoutineView,
      await done("routine.create", { name: "Ceiling", runAt: FUTURE, prompt: "Check" }, as(SAM)),
    );
    nextStart = async () =>
      Promise.resolve({
        outcome: "skipped",
        conversation: "conv-1",
        reason: "ceiling",
      });
    expect(await runCommand("routine.run", { id: created.id }, as(SAM))).toMatchObject({
      ok: false,
      error: { code: "forbidden", message: ceilingMessage() },
    });
    expect((await routines.get(created.id))?.state).toBe("paused");
    expect(await routines.runs(created.id, { limit: 2 })).toEqual([
      {
        at: now.toISOString(),
        outcome: "skipped",
        conversation: "conv-1",
        error: ceilingMessage(),
        summary: null,
        costUsd: null,
      },
    ]);

    const recurring = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        { name: "Deleted chat", schedule: "0 9 * * *", prompt: "Check" },
        as(SAM),
      ),
    );
    nextStart = async () =>
      Promise.resolve({
        outcome: "failed",
        conversation: recurring.conversation ?? null,
        error: "Its conversation was deleted.",
        fatal: true,
      });
    expect(await runCommand("routine.run", { id: recurring.id }, as(SAM))).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect((await routines.get(recurring.id))?.state).toBe("paused");
  });

  it("reports not_set_up when routineRunner is absent", async () => {
    const created = Value.Parse(
      RoutineView,
      await done("routine.create", { name: "No runner", runAt: FUTURE, prompt: "Check" }, as(SAM)),
    );
    const ctx = testContext({
      person: SAM,
      cube,
      repoDir: resolve("fixtures/client"),
      routines,
      now: () => now,
    });
    expect(await runCommand("routine.run", { id: created.id }, ctx)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });

  it.each([
    ["busy", "Skipped while the conversation is busy."],
    ["question", "Skipped while waiting on an open confirmation or question."],
    ["followed_run", "Skipped while waiting on a followed run."],
  ] as const)(
    "passes the previous summary and records the same %s reason it reports",
    async (reason, message) => {
      const recurring = Value.Parse(
        RoutineView,
        await done(
          "routine.create",
          { name: "Weekly revenue", schedule: "0 9 * * 1", prompt: "Check revenue" },
          as(SAM),
        ),
      );
      await routines.addRun(recurring.id, {
        at: "2026-11-16T14:00:00.000Z",
        outcome: "quiet",
        summary: "Flat week over week.",
        error: null,
        conversation: recurring.conversation ?? null,
        costUsd: 0.01,
      });
      let capturedPrevious: PreviousRoutineRun | undefined;
      nextStart = async (_routine, { previousRun }) => {
        capturedPrevious = previousRun;
        return Promise.resolve({
          outcome: "skipped",
          conversation: recurring.conversation ?? "conv-1",
          reason,
        });
      };
      expect(await runCommand("routine.run", { id: recurring.id }, as(SAM))).toMatchObject({
        ok: false,
        error: { code: "conflict", message },
      });
      expect(await routines.runs(recurring.id, { limit: 1 })).toMatchObject([
        { outcome: "skipped", error: message, costUsd: null, summary: null },
      ]);
      expect(capturedPrevious).toEqual({
        at: "2026-11-16T14:00:00.000Z",
        outcome: "quiet",
        summary: "Flat week over week.",
      });
    },
  );
});

describe("routine.grant.revoke", () => {
  it("revokes an owner grant and rejects missing grants, non-owners, and admins", async () => {
    const created = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        { name: "Release check", schedule: "0 9 * * 1", prompt: "Check docs" },
        as(SAM),
      ),
    );
    const stored = await routines.get(created.id);
    if (stored === undefined) {
      throw new Error("Expected created routine in store.");
    }
    const { lastRun: _l, spendUsd: _s, ...raw } = stored;
    const grant = {
      id: "grant-1",
      command: "web.read",
      target: "https://docs.example.com/releases",
      label: "Read docs.example.com/releases",
      grantedAt: now.toISOString(),
    };
    await routines.update({ ...raw, grants: [grant] });

    expect(
      await runCommand("routine.grant.revoke", { id: created.id, grantId: grant.id }, as(MAYA)),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });

    expect(
      await runCommand("routine.grant.revoke", { id: created.id, grantId: grant.id }, as(LI)),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });

    expect(
      await runCommand("routine.grant.revoke", { id: created.id, grantId: "missing" }, as(SAM)),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });

    const after = Value.Parse(
      RoutineView,
      await done("routine.grant.revoke", { id: created.id, grantId: grant.id }, as(SAM)),
    );
    expect(after.grants).toEqual([]);
    expect((await routines.get(created.id))?.grants).toEqual([]);
  });

  it("leaves out a grant saved for a command that is no longer granted", async () => {
    const created = Value.Parse(
      RoutineView,
      await done(
        "routine.create",
        { name: "Event check", schedule: "0 9 * * 1", prompt: "Save the sale" },
        as(SAM),
      ),
    );
    const stored = await routines.get(created.id);
    if (stored === undefined) {
      throw new Error("Expected created routine in store.");
    }
    const { lastRun: _l, spendUsd: _s, ...raw } = stored;
    const grant = (command: string, target: string) => ({
      id: `grant-${command}`,
      command,
      target,
      label: target,
      grantedAt: now.toISOString(),
    });
    const kept = grant("app.publish", "app:weekly-sales");
    await routines.update({ ...raw, grants: [grant("event.publish", "event:sale"), kept] });
    const view = Value.Parse(RoutineView, await done("routine.get", { id: created.id }, as(SAM)));
    expect(view.grants).toEqual([kept]);
  });
});
