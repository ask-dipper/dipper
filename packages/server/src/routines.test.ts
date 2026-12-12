import { resolve } from "node:path";
import { memoryStores, type RoutineRunner } from "@dipper/core";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../scripts/test/eventually.ts";
import { fakeTimers, restoreClock, currentClock } from "../../../scripts/test/clock.ts";
import { fakeClock, settle } from "../test/clock-harness.ts";
import { logLines, stopLogLines } from "../test/telemetry/log-harness.ts";
import { routinePass, startRoutines } from "./routines.ts";

afterEach(stopLogLines);

/** A clock the test moves a minute at a time. */
function minuteClock() {
  const stopped = vi.fn();
  const { state, clock, tickAt } = fakeClock("2026-11-18T14:00:00.000Z", stopped);
  const minute = async () => {
    await settle();
    await tickAt(new Date(Date.parse(state.now) + 60_000).toISOString());
  };
  return { clock, minute, stopped };
}

describe("startRoutines", () => {
  it("makes a pass as it starts and each minute after, until stopped", async () => {
    const { clock, minute, stopped } = minuteClock();
    const pass = vi.fn(async () => Promise.resolve(0));
    const stop = startRoutines(pass, { clock });
    expect(pass).toHaveBeenCalledTimes(1);
    await minute();
    await minute();
    expect(pass).toHaveBeenCalledTimes(3);
    await stop();
    expect(stopped).toHaveBeenCalledTimes(1);
  });

  it("logs that the scheduler is running after a finished pass, at most every ten minutes", async () => {
    const lines = logLines();
    const { clock, minute } = minuteClock();
    const stop = startRoutines(async () => Promise.resolve(0), { clock, client: "acme" });
    for (let minutes = 0; minutes < 11; minutes += 1) {
      await minute();
    }
    await settle();
    await stop();
    const alive = lines.filter(({ event }) => event === "routine_scheduler_ran");
    expect(alive).toEqual([
      {
        level: "info",
        event: "routine_scheduler_ran",
        fields: { client: "acme", every_minutes: 10 },
      },
      {
        level: "info",
        event: "routine_scheduler_ran",
        fields: { client: "acme", every_minutes: 10 },
      },
    ]);
  });

  it("aborts dispatch and caps the wait for a stalled pass on shutdown", async () => {
    fakeTimers();
    try {
      const { clock, stopped } = minuteClock();
      const pending = Promise.withResolvers<number>();
      const pass = vi
        .fn<(now: () => Date, signal?: AbortSignal) => Promise<number>>()
        .mockReturnValue(pending.promise);
      const stop = startRoutines(pass, { clock });
      const done = stop();
      expect(stopped).toHaveBeenCalledOnce();
      expect(pass.mock.calls[0]?.[1]?.aborted).toBe(true);
      await currentClock().tickAsync(5_000);
      const completion: Promise<unknown> = done;
      expect(await completion).toBeUndefined();
      pending.resolve(0);
    } finally {
      restoreClock();
    }
  });

  it("logs failures from a failing pass and continues running on the next minute", async () => {
    const lines = logLines();
    const { clock, minute } = minuteClock();
    const pass = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new TypeError("store unreachable"))
      .mockResolvedValue(0);
    const stop = startRoutines(pass, { clock });
    await settle();
    await minute();
    await settle();
    await stop();
    expect(pass).toHaveBeenCalledTimes(2);
    expect(lines.filter(({ event }) => event === "routine_scheduler_failed")).toEqual([
      {
        level: "error",
        event: "routine_scheduler_failed",
        fields: { error: "TypeError" },
      },
    ]);
  });
});

describe("routinePass", () => {
  it("starts a second due routine and keeps logging while the first turn is pending", async () => {
    const stores = memoryStores(() => undefined);
    const dueAt = "2026-11-18T14:00:00.000Z";
    const routine: Parameters<typeof stores.routines.create>[0] = {
      id: "r1",
      owner: "sam@acme.com",
      name: "Launch follow-up",
      kind: "one_off",
      schedule: null,
      runAt: dueAt,
      prompt: "Check conversion.",
      skill: null,
      skillInputs: {},
      delivery: "always",
      conversation: null,
      grants: [],
      state: "active",
      pausedReason: null,
      createdAt: "2026-11-18T13:00:00.000Z",
      updatedAt: "2026-11-18T13:00:00.000Z",
    };
    await stores.routines.create(routine);
    await stores.routines.create({ ...routine, id: "r2" });
    const first =
      Promise.withResolvers<Awaited<Awaited<ReturnType<RoutineRunner["start"]>>["settled"]>>();
    const result: Awaited<typeof first.promise> = {
      outcome: "ran",
      conversation: "conv-1",
      summary: null,
      error: null,
      costUsd: 0.02,
    };
    const runner: RoutineRunner = {
      createConversation: async () => Promise.resolve("conv-1"),
      hasConversation: async () => Promise.resolve(true),
      start: vi.fn<RoutineRunner["start"]>(async (selected) =>
        Promise.resolve({
          status: "started",
          conversation: "conv-1",
          settled: selected.id === "r1" ? first.promise : Promise.resolve(result),
        }),
      ),
    };
    const config = {
      repoDir: resolve("fixtures/client"),
      cube: { apiUrl: "http://localhost:1", secret: "test" },
    };
    const lines = logLines();
    const { clock, minute } = minuteClock();
    const stop = startRoutines(routinePass(config, stores, runner), { clock });
    try {
      await eventually(() => {
        expect(runner.start).toHaveBeenCalledTimes(2);
      });
      for (let minutes = 0; minutes < 11; minutes += 1) {
        await minute();
      }
      await eventually(() => {
        expect(lines.filter(({ event }) => event === "routine_scheduler_ran")).toHaveLength(2);
      });
      expect(runner.start).toHaveBeenCalledTimes(2);
      expect((await stores.routines.get("r1"))?.state).toBe("active");
      expect((await stores.routines.get("r2"))?.state).toBe("completed");
      first.resolve(result);
      await eventually(async () => {
        const completed = await stores.routines.get("r1");
        expect(completed).toMatchObject({
          state: "completed",
          conversation: "conv-1",
          lastRun: { outcome: "ran" },
        });
      });
      expect(await stores.routines.runs("r1", { limit: 10 })).toHaveLength(1);
    } finally {
      first.resolve(result);
      await stop();
    }
  });
});
