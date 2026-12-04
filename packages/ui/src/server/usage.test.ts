import { afterEach, describe, expect, it } from "vitest";
import { fakeClock } from "../../test/server/clock-harness.ts";
import { logLines, reportedErrors, stopLogLines } from "../../test/server/telemetry/log-harness.ts";
import { memoryOnly, startNightly } from "./usage.ts";

afterEach(stopLogLines);

describe("the nightly rollup", () => {
  it("runs when the server starts, then once for each new UTC day, checking every hour", async () => {
    const days: string[] = [];
    const { state, clock, tickAt } = fakeClock("2026-11-18T15:00:00Z");
    const stop = startNightly(async (today) => {
      days.push(today);
      return Promise.resolve();
    }, clock);
    await tickAt("2026-11-18T16:00:00Z");
    await tickAt("2026-11-18T23:59:59Z");
    expect(days).toEqual(["2026-11-18"]);
    await tickAt("2026-11-19T00:59:59Z");
    await tickAt("2026-11-19T01:59:59Z");
    expect(days).toEqual(["2026-11-18", "2026-11-19"]);
    expect(state.everyMs).toBe(60 * 60 * 1000);
    await stop();
    expect(state.stopped).toBe(true);
  });

  it("reports a run that fails, and tries the day again at the next hour", async () => {
    const failures: unknown[] = [];
    const down = new Error("Postgres is down.");
    const answers = [async () => Promise.reject(down), async () => Promise.resolve()];
    const days: string[] = [];
    const { clock, tickAt } = fakeClock("2026-11-18T00:10:00Z");
    startNightly(
      async (today) => {
        days.push(today);
        return answers.shift()?.();
      },
      clock,
      (error) => failures.push(error),
    );
    await tickAt("2026-11-18T01:10:00Z");
    await tickAt("2026-11-18T02:10:00Z");
    expect(failures).toEqual([down]);
    expect(days).toEqual(["2026-11-18", "2026-11-18"]);
  });

  it("logs a failed run by its class with no data, and reports what was thrown", async () => {
    const lines = logLines();
    const errors = reportedErrors();
    const { clock } = fakeClock("2026-11-18T00:10:00Z");
    startNightly(async () => Promise.reject(new TypeError("No rows for sam@acme.com")), clock);
    await new Promise((resolve) => setImmediate(resolve));
    expect(lines).toEqual([
      { level: "error", event: "usage_rollup_failed", fields: { error: "TypeError" } },
    ]);
    expect(JSON.stringify(lines)).not.toContain("sam@acme.com");
    expect(errors).toEqual([expect.any(TypeError)]);
  });

  it("doesn't start a run while one is still going", async () => {
    let finish = (): void => undefined;
    let runs = 0;
    const { clock, tickAt } = fakeClock("2026-11-18T00:10:00Z");
    startNightly(async () => {
      runs += 1;
      return new Promise<void>((resolve) => (finish = resolve));
    }, clock);
    await tickAt("2026-11-19T00:10:00Z");
    expect(runs).toBe(1);
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    await tickAt("2026-11-19T01:10:00Z");
    expect(runs).toBe(2);
  });
});

describe("openStores", () => {
  it("logs a usage event it couldn't record by its class with no data, and reports it", async () => {
    const lines = logLines();
    const errors = reportedErrors();
    const stores = memoryOnly();
    const event = { command: "query.run", person: "sam@acme.com", app: null, ms: 5, ok: true };
    // A time that isn't one fails the write, as Postgres would refuse it.
    stores.usage.record({ ...event, at: "never", surface: "web" });
    await stores.settled();
    expect(lines).toEqual([
      { level: "error", event: "usage_store_failed", fields: { error: "RangeError" } },
    ]);
    expect(JSON.stringify(lines)).not.toContain("Invalid time");
    expect(errors).toEqual([expect.any(RangeError)]);
  });
});
