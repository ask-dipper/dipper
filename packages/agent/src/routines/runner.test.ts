// Tests for the RoutineRunner over Pi Durable conversations and the faux AI model.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import {
  contextFor,
  memoryLedger,
  memoryRoutines,
  runDueRoutines,
  type Routine,
} from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, onTestFinished, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { closeAfterTest, sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { messageText } from "../content/blocks.ts";
import {
  answerAfter,
  questionsIn,
  routineTurn,
  runs,
  testAgent,
  testRepo,
} from "../test/fixtures.ts";
import { rulesFirst } from "../test/rules-first.ts";
import type { Agent } from "../agent.ts";
import type { AgentEvent } from "../types.ts";

import * as usage from "../usage/conversation.ts";
import { NONE } from "../usage/spending.ts";

const shared = sharedRepoAndCube();
const SAM = "sam@acme.com";
const CAPS = { fairUseUsd: 50, ceilingUsd: 150 };

function oneOff(overrides: Partial<Routine> = {}): Routine {
  return {
    id: "r1",
    owner: SAM,
    name: "Check conversion",
    kind: "one_off",
    schedule: null,
    runAt: "2026-11-19T14:00:00.000Z",
    prompt: "Check how conversion held up.",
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

describe("RoutineRunner", () => {
  it.each(["always", "quiet_when_unchanged"] as const)(
    "settles %s delivery once across a restart",
    async (delivery) => {
      const folder = await mkdtemp(join(tmpdir(), "dipper-routine-"));
      // Closing the agent checkpoints SQLite. Keep the database directory
      // until that completes, including when an assertion fails mid-restart.
      let running: Agent | undefined;
      onTestFinished(async () => {
        try {
          await running?.close();
        } finally {
          await rm(folder, { recursive: true, force: true });
        }
      });
      const file = join(folder, "pi.sqlite");
      const snapshot = join(folder, "restart.sqlite");
      const setup = { repoDir: shared.repoDir, apiUrl: shared.cube.apiUrl };
      // Capture exactly what a restart would see while the model is still answering.
      const first = await testAgent({
        ...setup,
        file,
        responses: [
          () => {
            const db = new DatabaseSync(file);
            try {
              db.prepare("VACUUM INTO ?").run(snapshot);
            } finally {
              db.close();
            }
            return fauxAssistantMessage("Done.");
          },
        ],
      });
      running = first.agent;
      const { id } = await first.agent.create(SAM);
      const routine = oneOff({
        kind: "recurring",
        schedule: "0 9 * * *",
        runAt: null,
        conversation: id,
        delivery,
      });
      const options = { requestId: "restart", at: new Date("2026-11-19T14:00:00Z") };
      // The faux model always reports zero spend. Simulate previous turns costing $2.
      const totals = vi.spyOn(usage, "usageOf").mockResolvedValue({ ...NONE, costUsd: 2 });
      onTestFinished(() => {
        totals.mockRestore();
      });
      await routineTurn(await first.agent.routineRunner.start(routine, options));
      await first.agent.close();
      running = undefined;

      totals.mockResolvedValue({ ...NONE, costUsd: 2.25 });
      const { agent } = await testAgent({
        ...setup,
        file: snapshot,
        responses: [
          fauxAssistantMessage(
            'Checked.\n\n<routine-summary quiet="true">Stable.</routine-summary>',
          ),
        ],
      });
      running = agent;
      const result = await routineTurn(await agent.routineRunner.start(routine, options));
      const quiet = delivery === "quiet_when_unchanged";
      expect(result.outcome).toBe(quiet ? "quiet" : "ran");
      const detail = await agent.get(SAM, id);
      expect(detail?.unread).toBe(!quiet);
      expect(detail?.history[0]).toMatchObject(
        quiet
          ? { quiet: true, text: "Nov 19 · 9:00 AM · Nothing new" }
          : { text: "Thursday, Nov 19 · 9:00 AM" },
      );
      expect(result.costUsd).toBe(0.25);
      await agent.read(SAM, id);
      totals.mockResolvedValue({ ...NONE, costUsd: 3 });
      const repeated = await routineTurn(await agent.routineRunner.start(routine, options));
      expect(repeated.costUsd).toBe(0.25);
      const replay = await agent.get(SAM, id);
      expect(replay?.unread).toBe(false);
      expect(replay?.history).toEqual(detail?.history);
    },
  );

  it("runs a one-off in an existing conversation, keeping context, clock, unread, SSE, usage, and requestId dedup", async () => {
    const ledger = memoryLedger();
    const seen: Message[][] = [];
    let now = new Date("2026-11-18T14:00:00.000Z");
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      ledger,
      caps: CAPS,
      clock: () => now,
      responses: [
        fauxAssistantMessage("Earlier reply about launch traffic."),
        answerAfter(seen, "Conversion held at 3.4%."),
      ],
    });
    closeAfterTest(async () => agent.close());

    const { id } = await agent.create(SAM, { title: "Launch" });
    await agent.send(SAM, id, { text: "Track launch today." });
    await agent.idle(SAM, id);
    await agent.read(SAM, id);

    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    closeAfterTest(stop);

    now = new Date("2026-11-19T14:00:00.000Z");
    const routine = oneOff({ conversation: id });
    const started = await agent.routineRunner.start(routine, {
      requestId: "req-1",
      at: now,
    });
    expect(started.conversation).toBe(id);

    const result = await routineTurn(started);
    expect(result.outcome).toBe("ran");
    expect(result.costUsd).toBe(0);

    // Duplicate requestId does not send another turn to the AI model.
    const dup = await agent.routineRunner.start(routine, { requestId: "req-1", at: now });
    expect((await routineTurn(dup)).outcome).toBe("ran");
    expect(seen).toHaveLength(1);

    // Existing context + scheduled note + updated model clock are visible to the model.
    const modelInput = seen[0] ?? [];
    const systems = modelInput.filter((m) => m.role === "system");
    expect(JSON.stringify(systems)).toContain("2026-11-19T14:00:00.000Z");
    expect(
      modelInput.some((m) => JSON.stringify(m).includes("Earlier reply about launch traffic.")),
    ).toBe(true);
    expect(
      modelInput.some(
        (m) =>
          JSON.stringify(m).includes("Do not ask") ||
          JSON.stringify(m).includes("instead of calling ask"),
      ),
    ).toBe(true);

    // Live SSE events and persisted history both show Dipper's line and the agent reply.
    expect(events).toContainEqual({
      type: "dipper",
      text: "Scheduled run: Check conversion (Nov 19, 2026, 9:00 AM)",
    });
    expect(events).toContainEqual({ type: "text", delta: "Conversion held at 3.4%." });

    const detail = await agent.get(SAM, id);
    expect(detail?.unread).toBe(true);
    expect(detail?.history).toEqual([
      expect.objectContaining({ type: "person", text: "Track launch today." }),
      expect.objectContaining({ type: "agent", text: "Earlier reply about launch traffic." }),
      {
        type: "dipper",
        text: "Scheduled run: Check conversion (Nov 19, 2026, 9:00 AM)",
        at: "2026-11-19T14:00:00.000Z",
      },
      expect.objectContaining({ type: "agent", text: "Conversion held at 3.4%." }),
    ]);

    await eventually(() => {
      expect(ledger.runs().length).toBeGreaterThanOrEqual(2);
      expect(ledger.runs().at(-1)?.inputTokens).toBeGreaterThan(0);
    });
  });

  it("creates a new conversation titled after the routine when conversation is null", async () => {
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [fauxAssistantMessage("Fresh conversation answer.")],
    });
    closeAfterTest(async () => agent.close());

    const at = new Date("2026-11-19T14:00:00.000Z");
    const started = await agent.routineRunner.start(oneOff({ name: "Daily check" }), {
      requestId: "req-new",
      at,
    });
    expect(started.conversation).toBeTruthy();
    const result = await routineTurn(started);
    expect(result.outcome).toBe("ran");

    const detail = await agent.get(SAM, result.conversation);
    expect(detail?.title).toBe("Daily check");
    expect(detail?.history).toEqual([
      {
        type: "dipper",
        text: "Scheduled run: Daily check (Nov 19, 2026, 9:00 AM)",
        at: "2026-11-19T14:00:00.000Z",
      },
      expect.objectContaining({ type: "agent", text: "Fresh conversation answer." }),
    ]);
  });

  it("injects bound skill steps and inputs, and handles a missing skill fatally", async () => {
    const repoDir = await testRepo();
    await mkdir(join(repoDir, "skills", "promo-check"), { recursive: true });
    await writeFile(
      join(repoDir, "skills", "promo-check", "SKILL.md"),
      `---
name: promo-check
description: Checks a promotion.
inputs:
  - name: campaign
    prompt: Which campaign?
    required: true
---
Check orders for the named campaign.`,
    );
    const seen: Message[][] = [];
    const { agent } = await testAgent({
      repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [answerAfter(seen, "Promo looked strong.")],
    });
    closeAfterTest(async () => agent.close());

    const at = new Date("2026-11-19T14:00:00.000Z");
    const started = await agent.routineRunner.start(
      oneOff({ prompt: null, skill: "promo-check", skillInputs: { campaign: "bfcm" } }),
      { requestId: "req-skill", at },
    );
    expect((await routineTurn(started)).outcome).toBe("ran");
    const userMessage = (seen[0] ?? []).find((m) => m.role === "user");
    const promptSent =
      userMessage?.role === "user"
        ? typeof userMessage.content === "string"
          ? userMessage.content
          : messageText(userMessage.content)
        : "";
    expect(promptSent).toContain("Which campaign?\nbfcm");
    expect(promptSent).toContain('<skill name="promo-check"');
    expect(promptSent).toContain("Check orders for the named campaign.");

    // Missing skill writes a Dipper note without calling the AI model and marks fatal.
    const { id } = await agent.create(SAM, { title: "Skill missing" });
    const missing = await agent.routineRunner.start(
      oneOff({ conversation: id, prompt: null, skill: "deleted-skill" }),
      { requestId: "req-missing-skill", at },
    );
    expect(missing).toEqual({
      outcome: "failed",
      conversation: id,
      fatal: true,
      error: "The skill deleted-skill is no longer available.",
    });
    const detail = await agent.get(SAM, id);
    expect(detail?.unread).toBe(true);
    expect(detail?.history[0]).toMatchObject({ type: "dipper" });
  });

  it("skips when over the monthly AI ceiling without calling the AI model", async () => {
    const ledger = memoryLedger();
    await ledger.add({
      at: "2026-11-18T10:00:00.000Z",
      month: "2026-11",
      person: SAM,
      surface: "chat",
      conversation: "other",
      model: "faux/faux-1",
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 150,
    });
    const { agent, faux } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      ledger,
      caps: CAPS,
      responses: [fauxAssistantMessage("Should not run")],
    });
    closeAfterTest(async () => agent.close());

    const { id } = await agent.create(SAM, { title: "Capped" });
    const started = await agent.routineRunner.start(oneOff({ conversation: id }), {
      requestId: "req-capped",
      at: new Date("2026-11-19T14:00:00.000Z"),
    });
    expect(started).toEqual({ outcome: "skipped", conversation: id, reason: "ceiling" });
    expect(started).not.toHaveProperty("settled");
    expect(faux.state.callCount).toBe(0);
    const detail = await agent.get(SAM, id);
    expect(detail?.unread).toBe(true);
    expect(detail?.history[0]).toMatchObject({ type: "dipper" });
  });

  it("reports failed when the AI model stops with an error", async () => {
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [
        fauxAssistantMessage("", { stopReason: "error", errorMessage: "Invalid request" }),
      ],
    });
    closeAfterTest(async () => agent.close());

    const started = await agent.routineRunner.start(oneOff(), {
      requestId: "req-err",
      at: new Date("2026-11-19T14:00:00.000Z"),
    });
    const result = await routineTurn(started);
    expect(result.outcome).toBe("failed");
    expect(result.error).toBe("Invalid request");
  });

  it("pauses active routines automatically when their conversation is deleted", async () => {
    const routines = memoryRoutines();
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      routines,
    });
    closeAfterTest(async () => agent.close());

    const { id } = await agent.create(SAM, { title: "To delete" });
    await routines.create({
      ...oneOff({ id: "r-del", conversation: id }),
    });
    expect(await agent.remove(SAM, id)).toBe(true);
    const after = await routines.get("r-del");
    expect(after?.state).toBe("paused");
    expect(after?.pausedReason).toContain("removed from chat history");
  });

  it("supports end-to-end routine.create in current chat followed by scheduled execution", async () => {
    const routines = memoryRoutines();
    let now = new Date("2026-11-18T14:00:00.000Z");
    const repoDir = await testRepo();
    const { agent } = await testAgent({
      repoDir,
      apiUrl: shared.cube.apiUrl,
      routines,
      clock: () => now,
      responses: rulesFirst([
        runs(
          "routine.create",
          {
            name: "Sale follow-up",
            runAt: "2026-11-19T14:00:00.000Z",
            prompt: "Compare today's orders with yesterday.",
            conversation: "current",
          },
          "call-create",
        ),
        fauxAssistantMessage("Scheduled your follow-up for tomorrow."),
        fauxAssistantMessage("Orders held steady today."),
      ]),
    });
    closeAfterTest(async () => agent.close());

    const { id } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    closeAfterTest(stop);

    await agent.send(SAM, id, { text: "Check back tomorrow in this chat." });
    await agent.idle(SAM, id);

    const [asked] = questionsIn(events);
    if (asked === undefined) {
      throw new Error("Expected confirmation question");
    }
    expect(asked.questions[0]?.question).toBe("Create the routine Sale follow-up?");

    await agent.answer(SAM, id, asked.id, [{ question: 0, picked: ["Allow"] }]);
    await agent.idle(SAM, id);

    const [created] = await routines.list({ owner: SAM });
    if (created === undefined) {
      throw new Error("Expected created routine");
    }
    expect(created.conversation).toBe(id);

    now = new Date("2026-11-19T14:00:00.000Z");
    const ran = await runDueRoutines({
      store: routines,
      runner: agent.routineRunner,
      settings: async () => Promise.resolve({ timezone: "America/New_York" }),
      contextOf: async (email) =>
        contextFor({ repoDir, cube: { apiUrl: shared.cube.apiUrl, secret: "test" } }, email, {
          name: "chat",
        }),
      now: () => now,
      report: (error) => {
        throw error instanceof Error ? error : new Error(String(error));
      },
    });
    expect(ran).toBe(1);
    const finished = await routines.get(created.id);
    expect(finished?.state).toBe("completed");
    expect(finished?.lastRun?.outcome).toBe("ran");

    const detail = await agent.get(SAM, id);
    expect(detail?.history.at(-2)).toEqual({
      type: "dipper",
      text: "Scheduled run: Sale follow-up (Nov 19, 2026, 9:00 AM)",
      at: "2026-11-19T14:00:00.000Z",
    });
    expect(detail?.history.at(-1)).toMatchObject({
      type: "agent",
      text: "Orders held steady today.",
    });
  });
});
