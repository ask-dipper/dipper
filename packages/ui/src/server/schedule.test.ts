import { describe, expect, it, vi } from "vitest";
import { fakeClock, settle } from "../../test/server/clock-harness.ts";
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
