// Integration tests for routine-scoped permissions, pause-and-promote, red lines, and test-run-to-teach.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  callLine,
  contextFor,
  doneLine,
  fakeSandbox,
  memoryRoutines,
  runCommand,
  type Routine,
} from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { messageText } from "../content/blocks.ts";
import { saveRoutineGrant } from "./routine-grants.ts";
import { closeAfterTest, sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, questionsIn, runs, testAgent, testRepo } from "../test/fixtures.ts";
import { rulesFirst } from "../test/rules-first.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();
const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const PRIYA = "priya@acme.com";

function recurring(overrides: Partial<Routine> = {}): Routine {
  return {
    id: "r-grant",
    owner: SAM,
    name: "Release watch",
    kind: "recurring",
    schedule: "0 9 * * 1",
    runAt: null,
    prompt: "Check release notes.",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation: null,
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt: "2026-11-18T14:00:00.000Z",
    updatedAt: "2026-11-18T14:00:00.000Z",
    lastRun: null,
    spendUsd: 0,
    ...overrides,
  };
}

const readsWeb = (url: string, id: string) =>
  fauxAssistantMessage(
    fauxToolCall("run_command", { command: "web.read", input: { url } }, { id }),
    { stopReason: "toolUse" },
  );

function textOf(message: Message): string {
  return typeof message.content === "string" ? message.content : messageText(message.content);
}

function optionLabels(events: readonly AgentEvent[], id: string): string[] {
  const asked = questionsIn(events).find((q) => q.id === id);
  return asked?.questions[0]?.options.map((o) => o.label) ?? [];
}

function optionDescriptions(events: readonly AgentEvent[], id: string): string[] {
  const asked = questionsIn(events).find((q) => q.id === id);
  return asked?.questions[0]?.options.map((o) => o.description) ?? [];
}

async function waitForQuestion(events: readonly AgentEvent[], id: string): Promise<void> {
  await eventually(() => {
    expect(events).toContainEqual<unknown>(expect.objectContaining({ type: "questions", id }));
  });
}

async function widenFirstWebGrant(
  routines: ReturnType<typeof memoryRoutines>,
  routineId: string,
  target: string,
): Promise<{ readonly latest: Routine; readonly initialGrant: Routine["grants"][number] }> {
  const saved = await routines.get(routineId);
  const firstGrant = saved?.grants[0];
  if (saved === undefined || firstGrant === undefined) {
    throw new Error("Expected saved routine grant.");
  }
  const { lastRun: _l, spendUsd: _s, ...rawSaved } = saved;
  await routines.update({
    ...rawSaved,
    grants: [{ ...firstGrant, target }],
  });
  const latest = (await routines.get(routineId)) ?? saved;
  return { latest, initialGrant: firstGrant };
}

it("keeps both grants when two approval cards are answered together", async () => {
  const store = memoryRoutines();
  const saved = recurring();
  await store.create(saved);
  const now = new Date("2026-11-19T14:00:00.000Z");
  const targets = ["docs.example.test", "notes.example.test"].map(
    (host) => `https://${host}/releases/`,
  );
  await Promise.all(
    targets.map(async (target) =>
      saveRoutineGrant(
        store,
        SAM,
        {
          routineId: saved.id,
          command: "web.read",
          target,
          label: "Read releases",
        },
        now,
      ),
    ),
  );
  const routine = await store.get(saved.id);
  expect(routine?.grants.map(({ target }) => target).toSorted()).toEqual(targets);
});

describe("web.read routine grants", () => {
  it("pauses with 3 options, saves path-prefix grant on Allow always without widening host, and respects revoke", async () => {
    const routines = memoryRoutines();
    const read = vi.fn(async (url: string) => Promise.resolve({ url, text: "Release v2" }));
    const now = new Date("2026-11-19T14:00:00.000Z");
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      routines,
      web: { read },
      now: now.toISOString(),
      responses: [
        readsWeb("https://docs.example.com/releases/v1", "w-1"),
        readsWeb("https://docs.example.com/releases/v1", "w-2"),
        readsWeb("https://docs.example.com/releases/v1?leak=secret", "w-3"),
        fauxAssistantMessage("Checked releases."),
        readsWeb("https://docs.example.com/releases/v2", "w-4"),
        readsWeb("https://docs.example.com/other", "w-5"),
        fauxAssistantMessage("Second run done."),
        readsWeb("https://docs.example.com/releases/v2", "w-6"),
        fauxAssistantMessage("Third run ended."),
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id: convId } = await agent.create(SAM, { title: "Release watch" });
    const routine = recurring({ conversation: convId });
    await routines.create(routine);

    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, convId, (event) => events.push(event));
    closeAfterTest(stop);

    await agent.routineRunner.start(routine, {
      requestId: "g-1",
      at: new Date("2026-11-19T14:00:00.000Z"),
    });

    await waitForQuestion(events, "host-w-1");
    expect(optionLabels(events, "host-w-1")).toEqual([
      "Allow once",
      "Allow always for this routine",
      "Don't allow",
    ]);
    expect(optionDescriptions(events, "host-w-1")[1]).toContain(
      "Read docs.example.com/releases/v1",
    );

    expect(
      await agent.answer(SAM, convId, "host-w-1", [
        { question: 0, picked: ["Allow always for this routine"] },
      ]),
    ).toEqual({ ok: true });

    await waitForQuestion(events, "host-w-3");
    expect(optionLabels(events, "host-w-3")).toEqual(["Allow", "Don't allow"]);
    await agent.answer(SAM, convId, "host-w-3", [{ question: 0, picked: ["Don't allow"] }]);
    await agent.idle(SAM, convId);

    expect(read).toHaveBeenCalledTimes(1);
    const { initialGrant, latest } = await widenFirstWebGrant(
      routines,
      routine.id,
      "https://docs.example.com/releases",
    );
    expect(initialGrant).toMatchObject({
      command: "web.read",
      target: "https://docs.example.com/releases/v1",
      label: "Read docs.example.com/releases/v1",
    });

    const run2 = await agent.routineRunner.start(latest, {
      requestId: "g-2",
      at: new Date("2026-11-23T14:00:00.000Z"),
    });
    expect(run2).toHaveProperty("settled");
    await waitForQuestion(events, "host-w-5");
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(
      "https://docs.example.com/releases/v2",
      expect.any(AbortSignal),
    );
    expect(optionLabels(events, "host-w-5")).toEqual([
      "Allow once",
      "Allow always for this routine",
      "Don't allow",
    ]);
    await agent.answer(SAM, convId, "host-w-5", [{ question: 0, picked: ["Don't allow"] }]);
    await agent.idle(SAM, convId);

    const ctx = {
      ...(await contextFor(
        { repoDir: shared.repoDir, cube: { apiUrl: shared.cube.apiUrl, secret: "test" } },
        SAM,
        { name: "chat" },
      )),
      routines,
    };
    expect(
      await runCommand("routine.grant.revoke", { id: routine.id, grantId: initialGrant.id }, ctx),
    ).toMatchObject({ ok: true, result: { grants: [] } });

    const revoked = (await routines.get(routine.id)) ?? routine;
    const run3 = await agent.routineRunner.start(revoked, {
      requestId: "g-3",
      at: new Date("2026-11-30T14:00:00.000Z"),
    });
    expect(run3).toHaveProperty("settled");
    await waitForQuestion(events, "host-w-6");
    await agent.answer(SAM, convId, "host-w-6", [{ question: 0, picked: ["Don't allow"] }]);
    await agent.idle(SAM, convId);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("allows once without saving a grant onto the routine", async () => {
    const routines = memoryRoutines();
    const read = vi.fn(async (url: string) => Promise.resolve({ url, text: "Page text" }));
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      routines,
      web: { read },
      responses: [
        readsWeb("https://docs.example.com/releases", "once-1"),
        readsWeb("https://docs.example.com/releases", "once-2"),
        fauxAssistantMessage("Read once."),
        readsWeb("https://docs.example.com/releases", "once-3"),
        fauxAssistantMessage("Second blocked."),
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id: convId } = await agent.create(SAM);
    const routine = recurring({ conversation: convId });
    await routines.create(routine);

    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, convId, (event) => events.push(event));
    closeAfterTest(stop);

    await agent.routineRunner.start(routine, {
      requestId: "once-r1",
      at: new Date("2026-11-19T14:00:00.000Z"),
    });
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "host-once-1" }),
      );
    });
    await agent.answer(SAM, convId, "host-once-1", [{ question: 0, picked: ["Allow once"] }]);
    await agent.idle(SAM, convId);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await routines.get(routine.id))?.grants).toEqual([]);

    await agent.routineRunner.start(routine, {
      requestId: "once-r2",
      at: new Date("2026-11-26T14:00:00.000Z"),
    });
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "host-once-3" }),
      );
    });
    await agent.answer(SAM, convId, "host-once-3", [{ question: 0, picked: ["Don't allow"] }]);
    await agent.idle(SAM, convId);
  });
});

describe("write routine grants, red lines, live role checks, and code.run", () => {
  it("promotes eligible write, bypasses safe updates, enforces red-line fields and unreadPublish", async () => {
    const repoDir = await testRepo();
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-grant-data-"));
    const routines = memoryRoutines();
    const seen: Message[][] = [];
    const { agent } = await testAgent({
      repoDir,
      apiUrl: shared.cube.apiUrl,
      dataDir,
      routines,
      responses: [
        ...rulesFirst([runs("app.set", { app: "weekly-sales", title: "Weekly sales!" }, "c-1")]),
        fauxAssistantMessage("Updated title."),
        ...rulesFirst([
          runs("app.set", { app: "weekly-sales", title: "Weekly sales v2" }, "c-2"),
          runs("app.set", { app: "weekly-sales", archived: true }, "c-3"),
          runs("app.publish", { app: "weekly-sales" }, "c-4"),
          (context) => {
            seen.push(context.messages);
            return calls(
              "run_command",
              { command: "app.discard", input: { app: "weekly-sales", version: 0 } },
              "c-5",
            );
          },
        ]),
        fauxAssistantMessage("Finished checks."),
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id: convId } = await agent.create(MAYA, { title: "App maintainer" });
    const routine = recurring({ owner: MAYA, name: "App maintainer", conversation: convId });
    await routines.create(routine);

    const events: AgentEvent[] = [];
    const stop = await agent.watch(MAYA, convId, (event) => events.push(event));
    closeAfterTest(stop);

    await agent.routineRunner.start(routine, {
      requestId: "wr-1",
      at: new Date("2026-11-19T14:00:00.000Z"),
    });
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-c-1" }),
      );
    });
    const q1 = questionsIn(events).find((q) => q.id === "write-c-1");
    expect(q1?.questions[0]?.options.map((o) => o.label)).toEqual([
      "Allow once",
      "Allow always for this routine",
      "Don't allow",
    ]);
    await agent.answer(MAYA, convId, "write-c-1", [
      { question: 0, picked: ["Allow always for this routine"] },
    ]);
    await agent.idle(MAYA, convId);

    const appFile = join(repoDir, "apps", "weekly-sales", "app.yaml");
    expect(await readFile(appFile, "utf8")).toContain("title: Weekly sales!");

    const afterR1 = await routines.get(routine.id);
    if (afterR1 === undefined) {
      throw new Error("Expected saved routine.");
    }
    const { lastRun: _l, spendUsd: _s, ...raw } = afterR1;
    await routines.update({
      ...raw,
      grants: [
        ...afterR1.grants,
        {
          id: "g-pub",
          command: "app.publish",
          target: "app:weekly-sales",
          label: "Publish app weekly-sales",
          grantedAt: "2026-11-19T14:05:00.000Z",
        },
      ],
    });

    const latest = (await routines.get(routine.id)) ?? routine;
    const run2 = await agent.routineRunner.start(latest, {
      requestId: "wr-2",
      at: new Date("2026-11-26T14:00:00.000Z"),
    });
    expect(run2).toHaveProperty("settled");
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-c-3" }),
      );
    });
    expect(await readFile(appFile, "utf8")).toContain("title: Weekly sales v2");
    const qRed = questionsIn(events).find((q) => q.id === "write-c-3");
    expect(qRed?.questions[0]?.options.map((o) => o.label)).toEqual(["Allow", "Don't allow"]);
    await agent.answer(MAYA, convId, "write-c-3", [{ question: 0, picked: ["Don't allow"] }]);

    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-c-5" }),
      );
    });
    expect(seen.flat().map(textOf).join("\n")).toContain("app.draft.get");
    const qDiscard = questionsIn(events).find((q) => q.id === "write-c-5");
    expect(qDiscard?.questions[0]?.options.map((o) => o.label)).toEqual(["Allow", "Don't allow"]);
    await agent.answer(MAYA, convId, "write-c-5", [{ question: 0, picked: ["Don't allow"] }]);
    await agent.idle(MAYA, convId);
  });

  it("enforces live role checks even with a pre-existing grant", async () => {
    const repoDir = await testRepo();
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-role-grant-data-"));
    const routines = memoryRoutines();

    const accessPath = join(repoDir, "access.yaml");
    const accessText = await readFile(accessPath, "utf8");
    await writeFile(
      accessPath,
      accessText.replace(
        "{ email: priya@acme.com, role: editor,",
        "{ email: priya@acme.com, role: viewer,",
      ),
    );

    const seen: Message[][] = [];
    const { agent } = await testAgent({
      repoDir,
      apiUrl: shared.cube.apiUrl,
      dataDir,
      routines,
      responses: [
        runs("app.set", { app: "weekly-sales", title: "Viewer hijack" }, "role-1"),
        (context) => {
          seen.push(context.messages);
          return fauxAssistantMessage("Role blocked it.");
        },
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id: priyaConv } = await agent.create(PRIYA);
    const priyaRoutine = recurring({
      id: "r-priya",
      owner: PRIYA,
      conversation: priyaConv,
      grants: [
        {
          id: "g-priya",
          command: "app.set",
          target: "app:weekly-sales",
          label: "Update settings for app weekly-sales",
          grantedAt: "2026-11-18T14:00:00.000Z",
        },
      ],
    });
    await routines.create(priyaRoutine);
    await agent.routineRunner.start(priyaRoutine, {
      requestId: "role-check",
      at: new Date("2026-11-19T14:00:00.000Z"),
    });
    await agent.idle(PRIYA, priyaConv);

    const appYaml = await readFile(join(repoDir, "apps", "weekly-sales", "app.yaml"), "utf8");
    expect(appYaml).not.toContain("Viewer hijack");
    expect(seen.flat().map(textOf).join("\n")).toContain("forbidden");
  });

  it("keeps code.run asks interactive inside a recurring routine even with matching grants", async () => {
    const repoDir = await testRepo();
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-code-grant-data-"));
    const routines = memoryRoutines();

    const { agent } = await testAgent({
      repoDir,
      apiUrl: shared.cube.apiUrl,
      dataDir,
      routines,
      sandbox: fakeSandbox(async (run) => {
        await run.read();
        run.write(callLine("app.set", { app: "weekly-sales", title: "Sandbox change" }));
        await run.read();
        run.write(doneLine({ printed: "ok" }));
      }),
      responses: [
        ...rulesFirst([
          runs("command.describe", { name: "app.set" }, "describe-app"),
          runs("code.run", { code: "..." }, "code-1"),
        ]),
        fauxAssistantMessage("Code stopped."),
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id: mayaConv } = await agent.create(MAYA);
    const mayaRoutine = recurring({
      id: "r-maya",
      owner: MAYA,
      conversation: mayaConv,
      grants: [
        {
          id: "g-maya",
          command: "app.set",
          target: "app:weekly-sales",
          label: "Update settings for app weekly-sales",
          grantedAt: "2026-11-18T14:00:00.000Z",
        },
      ],
    });
    await routines.create(mayaRoutine);
    const mayaEvents: AgentEvent[] = [];
    const stopMaya = await agent.watch(MAYA, mayaConv, (event) => mayaEvents.push(event));
    closeAfterTest(stopMaya);

    await agent.routineRunner.start(mayaRoutine, {
      requestId: "code-batch",
      at: new Date("2026-11-19T15:00:00.000Z"),
    });
    await eventually(() => {
      expect(mayaEvents).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-code-1" }),
      );
    });
    const qBatch = questionsIn(mayaEvents).find((q) => q.id === "write-code-1");
    expect(qBatch?.questions[0]?.options.map((o) => o.label)).toEqual(["Allow", "Don't allow"]);
    await agent.answer(MAYA, mayaConv, "write-code-1", [{ question: 0, picked: ["Don't allow"] }]);
    await agent.idle(MAYA, mayaConv);
  });
});

describe("test-run-to-teach on routine.create", () => {
  it("offers Create & test now for recurring routines, opens conversation, and runs live right away", async () => {
    const routines = memoryRoutines();
    const replyByContext = (context: { readonly messages: readonly Message[] }) => {
      const joined = context.messages.map(textOf).join("\n");
      if (joined.includes("started the scheduled recurring routine")) {
        return fauxAssistantMessage(
          "Test check ran.\n\n<routine-summary>Baseline ok.</routine-summary>",
        );
      }
      return fauxAssistantMessage("Created and running a test turn now.");
    };
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      routines,
      responses: [
        ...rulesFirst([
          runs(
            "routine.create",
            { name: "Monday sales", schedule: "0 9 * * 1", prompt: "Summarize orders." },
            "cr-1",
          ),
        ]),
        replyByContext,
        replyByContext,
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id: chatId } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, chatId, (event) => events.push(event));
    closeAfterTest(stop);

    await agent.send(SAM, chatId, { text: "Create a Monday sales routine." });
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-cr-1" }),
      );
    });
    const q = questionsIn(events).find((each) => each.id === "write-cr-1");
    expect(q?.questions[0]?.options.map((o) => o.label)).toEqual([
      "Create & test now",
      "Create without running now",
      "Don't allow",
    ]);

    expect(
      await agent.answer(SAM, chatId, "write-cr-1", [
        { question: 0, picked: ["Create & test now"] },
      ]),
    ).toEqual({ ok: true });
    await agent.idle(SAM, chatId);

    const createdList = await routines.list({ owner: SAM });
    expect(createdList).toHaveLength(1);
    const created = createdList[0];
    if (created?.conversation === null || created?.conversation === undefined) {
      throw new Error("Expected recurring routine with dedicated conversation.");
    }
    expect(events).toContainEqual({
      type: "open_conversation",
      conversation: created.conversation,
    });

    await agent.idle(SAM, created.conversation);
    const detail = await agent.get(SAM, created.conversation);
    expect(detail?.history).toContainEqual<unknown>(
      expect.objectContaining({ type: "agent", text: "Test check ran." }),
    );
    await eventually(async () => {
      expect(await routines.runs(created.id, { limit: 10 })).toMatchObject([
        { outcome: "ran", summary: "Baseline ok." },
      ]);
    });
  });

  it("supports Create without running now and keeps 2 options for one-off routines", async () => {
    const routines = memoryRoutines();
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      routines,
      responses: [
        ...rulesFirst([
          runs(
            "routine.create",
            { name: "Silent schedule", schedule: "0 9 * * 1", prompt: "Check sales." },
            "cr-only",
          ),
        ]),
        fauxAssistantMessage("Created without running now."),
        runs(
          "routine.create",
          { name: "One-off", runAt: "2026-11-19T14:00:00.000Z", prompt: "Remind me." },
          "cr-oneoff",
        ),
        fauxAssistantMessage("Scheduled one-off."),
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id: chatId } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, chatId, (event) => events.push(event));
    closeAfterTest(stop);

    await agent.send(SAM, chatId, { text: "Schedule Monday sales without testing." });
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-cr-only" }),
      );
    });
    await agent.answer(SAM, chatId, "write-cr-only", [
      { question: 0, picked: ["Create without running now"] },
    ]);
    await agent.idle(SAM, chatId);

    expect(events.some((e) => e.type === "open_conversation")).toBe(false);
    const [createdRecurring] = await routines.list({ owner: SAM });
    if (createdRecurring === undefined) {
      throw new Error("Expected recurring routine.");
    }
    expect(await routines.runs(createdRecurring.id, { limit: 10 })).toEqual([]);

    await agent.send(SAM, chatId, { text: "And remind me tomorrow." });
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-cr-oneoff" }),
      );
    });
    const oneOffQuestion = questionsIn(events).find((each) => each.id === "write-cr-oneoff");
    expect(oneOffQuestion?.questions[0]?.options.map((o) => o.label)).toEqual([
      "Allow",
      "Don't allow",
    ]);
    await agent.answer(SAM, chatId, "write-cr-oneoff", [{ question: 0, picked: ["Allow"] }]);
    await agent.idle(SAM, chatId);
  });
});
