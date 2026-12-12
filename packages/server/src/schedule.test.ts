import { afterEach, describe, expect, it, vi } from "bun:test";
import { fakeClock, settle } from "../test/clock-harness.ts";
import { logLines, stopLogLines } from "../test/telemetry/log-harness.ts";
import { startAlerts } from "./alerts.ts";
import { startRoutines } from "./routines.ts";
import { startEvery } from "./schedule.ts";

const START = "2026-11-18T14:00:00.000Z";
const NEXT = "2026-11-18T14:05:00.000Z";
const LATER = "2026-11-18T14:10:00.000Z";

describe("startEvery", () => {
  it("makes a pass as it starts and each time the clock ticks, until stopped", async () => {
    const { clock, tickAt, state } = fakeClock(START);
    const pass = vi.fn(async () => Promise.resolve());
    const stop = startEvery(300_000, pass, { clock, failed: vi.fn() });
    expect(pass).toHaveBeenCalledTimes(1);
    await settle();
    await tickAt(NEXT);
    expect(pass).toHaveBeenCalledTimes(2);
    expect(state.everyMs).toBe(300_000);
    await stop();
    expect(state.stopped).toBe(true);
  });

  it("leaves a pass that is still running to finish", async () => {
    const { clock, tickAt } = fakeClock(START);
    let finish = (): void => undefined;
    const pass = vi.fn(
      async () =>
        new Promise<void>((done) => {
          finish = done;
        }),
    );
    startEvery(300_000, pass, { clock, failed: vi.fn() });
    await tickAt(NEXT);
    expect(pass).toHaveBeenCalledTimes(1);
    finish();
    await settle();
    await tickAt(LATER);
    expect(pass).toHaveBeenCalledTimes(2);
  });

  it("stops ticking immediately and waits for the current pass before closing its resources", async () => {
    const { clock, state, tickAt } = fakeClock(START);
    const pass = Promise.withResolvers<undefined>();
    const run = vi.fn<() => Promise<void>>().mockReturnValue(pass.promise);
    const stop = startEvery(300_000, run, { clock, failed: vi.fn() });
    const stopped = vi.fn();
    const settled = stop().then(stopped);

    expect(state.stopped).toBe(true);
    await tickAt(NEXT);
    expect(run).toHaveBeenCalledOnce();
    expect(stopped).not.toHaveBeenCalled();

    pass.resolve(undefined);
    await settled;
    expect(stopped).toHaveBeenCalledOnce();
  });

  it("reports a pass that fails, and makes the next one", async () => {
    const { clock, tickAt } = fakeClock(START);
    const down = new Error("no database");
    const pass = vi.fn<() => Promise<void>>().mockRejectedValueOnce(down).mockResolvedValue();
    const failed = vi.fn();
    startEvery(300_000, pass, { clock, failed });
    await settle();
    expect(failed).toHaveBeenCalledWith(down);
    await tickAt(NEXT);
    expect(pass).toHaveBeenCalledTimes(2);
  });
});

describe("the minute schedulers", () => {
  afterEach(stopLogLines);

  for (const { start, event } of [
    { start: startAlerts, event: "alert_scheduler_ran" },
    { start: startRoutines, event: "routine_scheduler_ran" },
  ]) {
    it(`runs on startup and every minute, logging ${event} every ten minutes`, async () => {
      const { clock, state, tickAt } = fakeClock(START);
      const lines = logLines();
      const heartbeats = () => lines.filter((line) => line.event === event);
      const alive = {
        level: "info",
        event,
        fields: { client: "acme", every_minutes: 10 },
      } as const;
      const pass = vi.fn<() => Promise<number>>().mockResolvedValue(0);
      const stop = start(pass, { clock, client: "acme" });
      await settle();
      expect(pass).toHaveBeenCalledOnce();
      expect(state.everyMs).toBe(60_000);
      expect(heartbeats()).toEqual([alive]);

      await tickAt("2026-11-18T14:01:00.000Z");
      await tickAt("2026-11-18T14:09:00.000Z");
      expect(heartbeats()).toEqual([alive]);

      await tickAt(LATER);
      await stop();
      expect(pass).toHaveBeenCalledTimes(4);
      expect(heartbeats()).toEqual([alive, alive]);
      expect(state.stopped).toBe(true);
    });
  }
});
